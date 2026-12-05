/**
 * Runs one `web-unified-search` (create, then poll until `complete`) through a
 * page, one in-page request per step, reporting progress after each step.
 */
import {
  collectUnifiedSearchInPage,
  requestUnifiedSearchStepInPage,
  toPageExpression,
  type UnifiedSearchStep,
} from "./page-scripts";
import type { SortOrder } from "../types/itinerary";
import type { UnifiedSearchRequestBody } from "./unified-search-api";

/** Anything that can run an expression in a Skyscanner page (`ChromeBrowser` in production). */
export interface PageEvaluator {
  evaluate<T>(expression: string): Promise<T>;
}

export interface UnifiedSearchOptions {
  endpoint: string;
  headers: Record<string, string>;
  body: UnifiedSearchRequestBody;
  deadlineMs: number;
  pollIntervalMs: number;
  /** Wait after a poll that brought new flights; defaults to `pollIntervalMs`. */
  pollAfterChangeMs?: number;
  /** Wait before the first poll; defaults to `pollIntervalMs`. */
  firstPollDelayMs?: number;
  /** Cap for one create/poll request; a request that hangs past it is a dead connection (e.g. proxy). */
  requestTimeoutMs: number;
  /** Stop once this many polls in a row add no itineraries (0 = wait for `complete`). */
  stablePolls: number;
  /** Only the best `maxItems` itineraries by `sort` leave the page. */
  keep: { sort: SortOrder; maxItems: number };
  /**
   * Continue a search another session created (e.g. one blocked mid-search): poll it right away instead
   * of creating a new one. Skyscanner does not tie a search to its browser, and polls return every flight so far.
   */
  resumeSessionId?: string;
}

export interface UnifiedSearchProgress {
  /** 1 for the create request, then 2, 3, … for polls. */
  step: number;
  status: UnifiedSearchStep["status"];
  resultCount: number;
  newResults: number;
  elapsedMs: number;
}

export interface UnifiedSearchOutcome {
  /** Last HTTP status; 403 means PerimeterX rejected the session, 0 a network failure. */
  httpStatus: number;
  /** Why polling stopped early: the request failed, or a 200 response was not valid JSON. */
  failure?: "network" | "malformed";
  complete: boolean;
  /** True when the deadline ended the search before Skyscanner reported `complete`. */
  timedOut: boolean;
  /** True when polling stopped because the result count stopped growing. */
  stable: boolean;
  upstreamRequests: number;
  /** Mean time of one search API request. */
  avgRequestMs: number;
  /** Mean time of the polls that found nothing new (~0.4 KB each): how fast this session's proxy is, 0 if none. */
  unchangedPollMs: number;
  /** Compressed bytes the search API sent, headers included. */
  transferBytes: number;
  elapsedMs: number;
  firstResultsMs: number | null;
  resultCount: number;
  /** JSON of `UnifiedSearchPayload`. */
  payloadJson: string;
  /**
   * Search id another session can resume with. The first one: a poll with the latest id may answer
   * "not modified" and send no flights.
   */
  resumeSessionId?: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runUnifiedSearch(
  page: PageEvaluator,
  options: UnifiedSearchOptions,
  onProgress?: (progress: UnifiedSearchProgress) => void,
): Promise<UnifiedSearchOutcome> {
  const startedAt = performance.now();
  const elapsedMs = () => Math.round(performance.now() - startedAt);
  const stateKey = `__search_${crypto.randomUUID().replaceAll("-", "")}`;
  const collect = () => page.evaluate<string>(toPageExpression(collectUnifiedSearchInPage, { stateKey, ...options.keep }));

  let upstreamRequests = 0;
  let requestMs = 0;
  let unchangedRequestMs = 0;
  let unchangedRequests = 0;
  let resumeSessionId = options.resumeSessionId;
  let httpStatus = 0;
  let failure: UnifiedSearchOutcome["failure"];
  let timedOut = false;
  let status: UnifiedSearchStep["status"];
  let sessionId: string | undefined;
  let resultCount = 0;
  let firstResultsMs: number | null = null;
  let unchangedPolls = 0;
  let transferBytes = 0;
  let lastChanged = true;

  const step = async (url: string, method: "POST" | "GET", body?: string) => {
    upstreamRequests++;
    const requestStartedAt = performance.now();
    const result = await page.evaluate<UnifiedSearchStep>(
      toPageExpression(requestUnifiedSearchStepInPage, {
        stateKey,
        url,
        method,
        body,
        headers: options.headers,
        timeoutMs: Math.max(1, Math.min(options.requestTimeoutMs, options.deadlineMs - elapsedMs())),
      }),
    );
    const tookMs = performance.now() - requestStartedAt;
    requestMs += tookMs;
    transferBytes += result.bytes ?? 0;
    lastChanged = result.changed !== false;
    if (result.changed === false) {
      unchangedRequestMs += tookMs;
      unchangedRequests++;
    }
    httpStatus = result.httpStatus;
    // A request cut by its own cap before the deadline is a dead connection, not a slow search.
    if (result.failure === "timeout") {
      if (elapsedMs() >= options.deadlineMs - 50) timedOut = true;
      else failure = "network";
    } else failure = result.failure;
    status = result.status ?? status;
    sessionId = result.sessionId ?? sessionId;
    resumeSessionId ??= sessionId;
    const newResults = result.resultCount - resultCount;
    resultCount = result.resultCount;
    // The first poll often adds nothing while agents are still being queried; count from the second.
    unchangedPolls = upstreamRequests > 2 && newResults === 0 ? unchangedPolls + 1 : 0;
    if (firstResultsMs === null && resultCount > 0) firstResultsMs = elapsedMs();
    if (httpStatus === 200 && !result.failure) {
      onProgress?.({ step: upstreamRequests, status, resultCount, newResults, elapsedMs: elapsedMs() });
    }
  };

  try {
    if (options.resumeSessionId) await step(options.endpoint + encodeURIComponent(options.resumeSessionId), "GET");
    else await step(options.endpoint, "POST", JSON.stringify(options.body));
    const firstPollDelayMs = options.resumeSessionId ? options.pollIntervalMs : (options.firstPollDelayMs ?? options.pollIntervalMs);
    const stable = () => options.stablePolls > 0 && resultCount > 0 && unchangedPolls >= options.stablePolls;
    while (httpStatus === 200 && !failure && !timedOut && status !== "complete" && sessionId && !stable()) {
      let waitMs = upstreamRequests === 1
        ? firstPollDelayMs
        : lastChanged ? (options.pollAfterChangeMs ?? options.pollIntervalMs) : options.pollIntervalMs;
      // A first-poll delay longer than the deadline allows is shortened so one poll still runs, unless
      // the deadline leaves no room for a poll (e.g. warm-up's create-only check).
      const firstPollRoomMs = options.deadlineMs - elapsedMs() - options.pollIntervalMs;
      if (upstreamRequests === 1 && firstPollRoomMs > 0) waitMs = Math.min(waitMs, firstPollRoomMs);
      if (elapsedMs() + waitMs > options.deadlineMs) {
        timedOut = true;
        break;
      }
      await sleep(waitMs);
      await step(options.endpoint + encodeURIComponent(sessionId), "GET");
    }
  } catch (error) {
    await collect().catch(() => undefined);
    throw error;
  }

  return {
    httpStatus,
    failure,
    complete: !timedOut && status === "complete",
    timedOut,
    stable: status !== "complete" && options.stablePolls > 0 && resultCount > 0 && unchangedPolls >= options.stablePolls,
    upstreamRequests,
    avgRequestMs: upstreamRequests ? Math.round(requestMs / upstreamRequests) : 0,
    unchangedPollMs: unchangedRequests ? Math.round(unchangedRequestMs / unchangedRequests) : 0,
    transferBytes,
    elapsedMs: elapsedMs(),
    firstResultsMs,
    resultCount,
    payloadJson: await collect(),
    resumeSessionId,
  };
}
