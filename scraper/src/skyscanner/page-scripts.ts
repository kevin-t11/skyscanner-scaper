/**
 * Functions that run INSIDE the Skyscanner page (via `Runtime.evaluate`), so
 * requests carry the browser's own cookies, TLS and PerimeterX state.
 * They are serialized with `toPageExpression`, so their bodies must not use
 * anything from outside the function (type-only imports are fine).
 */
import type { SortOrder } from "../types/itinerary";
import type { ApiAgent, ApiItinerary, UnifiedSearchRequestBody, UnifiedSearchResponse } from "./unified-search-api";

/** Builds a `Runtime.evaluate` expression that calls `pageFunction(args)` in the page. */
export const toPageExpression = <A>(pageFunction: (args: A) => unknown, args: A): string =>
  `(${pageFunction.toString()})(${JSON.stringify(args)})`;

// ---- Route lookup ----------------------------------------------------------

export interface RouteLookupResult {
  /** HTTP status of the search page; 0 when the request failed (see `failure`). */
  status: number;
  failure?: "timeout" | "network";
  finalUrl: string;
  originEntityId?: string;
  destinationEntityId?: string;
  destinationCityEntityId?: string;
}

/**
 * Fetches the server-rendered search page, whose `window.__internal` already
 * contains the route's entity ids, and extracts them.
 */
export async function lookupRouteEntitiesInPage(args: { pathAndQuery: string; timeoutMs: number }): Promise<RouteLookupResult> {
  let response: Response;
  let html: string;
  try {
    response = await fetch(args.pathAndQuery, { credentials: "include", signal: AbortSignal.timeout(args.timeoutMs) });
    html = await response.text();
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    return { status: 0, finalUrl: args.pathAndQuery, failure: timedOut ? "timeout" : "network" };
  }
  const firstMatch = (pattern: RegExp) => html.match(pattern)?.[1];
  return {
    status: response.status,
    finalUrl: response.url,
    originEntityId: firstMatch(/"originEntityId":"(\d+)"/),
    destinationEntityId: firstMatch(/"destinationEntityId":"(\d+)"/),
    destinationCityEntityId: firstMatch(/"destination":\{[^}]*?"geoContainerId":"(\d+)"/),
  };
}

// ---- Unified search --------------------------------------------------------
// The server drives the create/poll loop (so it can log each step); every step
// is one in-page request whose results are merged into page-side state.

export interface UnifiedSearchStepArgs {
  /** `globalThis` key holding this search's merged results until `collectUnifiedSearchInPage`. */
  stateKey: string;
  url: string;
  method: "POST" | "GET";
  body?: string;
  headers: Record<string, string>;
  /** Aborts the request (and its body transfer) after this long. */
  timeoutMs: number;
}

export interface UnifiedSearchStep {
  /** HTTP status; 403 means PerimeterX rejected the session, 0 that the request failed. */
  httpStatus: number;
  /** Set when the step produced no usable response. */
  failure?: "network" | "malformed" | "timeout";
  status?: UnifiedSearchResponse["context"]["status"];
  sessionId?: string;
  /** Distinct itineraries merged so far, across all steps. */
  resultCount: number;
  /** False when Skyscanner answered `*_not_modified`: nothing changed since the last poll, ~0.4 KB sent. */
  changed?: boolean;
  /** Compressed bytes received, headers included. */
  bytes?: number;
}

export interface UnifiedSearchPayload {
  results: ApiItinerary[];
  agents: ApiAgent[];
  /** Itineraries found in the page, before `results` was cut to the best `maxItems`. */
  received?: number;
  /** Of `received`, those with a price. */
  passed?: number;
}

export interface UnifiedSearchCollectArgs {
  stateKey: string;
  sort: SortOrder;
  maxItems: number;
}

interface UnifiedSearchState {
  results: Map<string, ApiItinerary>;
  agents: Map<string, ApiAgent>;
  /** Gateway that served the create request; polls send it back, as the site does. */
  gateway?: string;
}

/** One create (POST) or poll (GET) request. Polls sometimes return an empty list, so results are merged by id. */
export async function requestUnifiedSearchStepInPage(args: UnifiedSearchStepArgs): Promise<UnifiedSearchStep> {
  const store = globalThis as unknown as Record<string, UnifiedSearchState | undefined>;
  const state: UnifiedSearchState = (store[args.stateKey] ??= { results: new Map(), agents: new Map() });

  // Reading the body is part of the transfer: a drop there is a network failure, not bad JSON.
  let text: string;
  let bytes: number | undefined;
  try {
    const response = await fetch(args.url, {
      method: args.method,
      body: args.body,
      headers: state.gateway ? { ...args.headers, "x-gateway-servedby": state.gateway } : args.headers,
      credentials: "include",
      signal: AbortSignal.timeout(args.timeoutMs),
    });
    if (response.status !== 200) return { httpStatus: response.status, resultCount: state.results.size };
    state.gateway = response.headers.get("x-gateway-servedby") ?? state.gateway;
    text = await response.text();
    bytes = (performance.getEntriesByName(response.url, "resource").at(-1) as PerformanceResourceTiming | undefined)?.transferSize;
    performance.clearResourceTimings();
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    return { httpStatus: timedOut ? 200 : 0, failure: timedOut ? "timeout" : "network", resultCount: state.results.size };
  }

  let data: UnifiedSearchResponse;
  try {
    data = JSON.parse(text);
  } catch {
    return { httpStatus: 200, failure: "malformed", resultCount: state.results.size };
  }
  for (const itinerary of data.itineraries?.results ?? []) state.results.set(itinerary.id, itinerary);
  for (const agent of data.itineraries?.agents ?? []) state.agents.set(agent.id, agent);
  return {
    httpStatus: 200,
    status: data.context?.status,
    sessionId: data.context?.sessionId,
    resultCount: state.results.size,
    changed: !data.itineraries?.context?.status?.endsWith("_not_modified"),
    bytes,
  };
}

/**
 * Returns the best `maxItems` priced itineraries as JSON and frees the state. Big return searches hold
 * 2,000+ itineraries (~20 MB of JSON); ranking here keeps that off CDP. Price, duration and order
 * follow `rankItineraries`, which normalizes and sorts the kept ones again.
 */
export function collectUnifiedSearchInPage(args: UnifiedSearchCollectArgs): string {
  const store = globalThis as unknown as Record<string, UnifiedSearchState | undefined>;
  const state = store[args.stateKey];
  delete store[args.stateKey];
  const priced: { raw: ApiItinerary; price: number; durationMinutes: number; score: number }[] = [];
  // Mirrors `rankItineraries`: a flight it would reject (null option or leg, bad booking URL) is skipped here too.
  for (const raw of state?.results.values() ?? []) {
    try {
      const bookable = (raw.pricingOptions ?? []).flatMap((option) => {
        const agentId = option.agentIds?.[0] ?? option.items?.[0]?.agentId;
        const url = option.items?.[0]?.url;
        const amount = option.price?.amount;
        if (!agentId || !url || typeof amount !== "number") return [];
        new URL(url, location.origin);
        return [amount];
      });
      const price = raw.price?.raw ?? (bookable.length ? Math.min(...bookable) : Number.POSITIVE_INFINITY);
      if (!Number.isFinite(price)) continue;
      const durationMinutes = (raw.legs ?? []).reduce((total, leg) => total + (leg.durationInMinutes ?? 0), 0);
      priced.push({ raw, price, durationMinutes, score: raw.score ?? 0 });
    } catch {
      // Malformed: not counted as passed.
    }
  }
  type Priced = (typeof priced)[number];
  const compare: Record<SortOrder, (a: Priced, b: Priced) => number> = {
    best: (a, b) => b.score - a.score || a.price - b.price,
    cheapest: (a, b) => a.price - b.price || a.durationMinutes - b.durationMinutes,
    fastest: (a, b) => a.durationMinutes - b.durationMinutes || a.price - b.price,
  };
  priced.sort(compare[args.sort]);
  const payload: UnifiedSearchPayload = {
    // 5 spare flights in case one the page could not check fails to normalize (page code cannot read module constants).
    results: priced.slice(0, args.maxItems + 5).map((item) => item.raw),
    agents: state ? [...state.agents.values()] : [],
    received: state?.results.size ?? 0,
    passed: priced.length,
  };
  return JSON.stringify(payload);
}
