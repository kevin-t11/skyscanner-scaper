/** The search use case (`/url`, `/search`): places → route entities → in-page API search → ranked itineraries; and `/places`. */
import type { AppConfig } from "../config/app-config";
import { BrowserError, PlaceNotFoundError, SessionBlockedError, SessionNetworkError, UpstreamError } from "../errors";
import { createLogger, formatDuration, type Logger } from "../utils/logger";
import type { BrowserSession } from "../sessions/browser-session";
import type { SessionPool } from "../sessions/session-pool";
import type { Itinerary, SortOrder } from "../types/itinerary";
import { rankItineraries, type ItineraryCounts } from "../parsers/itinerary-normalizer";
import { lookupRouteEntitiesInPage, toPageExpression, type RouteLookupResult } from "../skyscanner/page-scripts";
import { isChallengeUrl, solvePressAndHold } from "../skyscanner/px-challenge";
import { autosuggestInPage, normalizePlaces, pickPlace, type AutosuggestResult, type Place } from "../skyscanner/places";
import type { Market } from "../config/markets";
import { buildSearchPath, buildSearchUrl, type FlightSearchQuery } from "../parsers/search-url";
import {
  buildUnifiedSearchBody,
  buildUnifiedSearchHeaders,
  UNIFIED_SEARCH_ENDPOINT,
  type RouteEntities,
} from "../skyscanner/unified-search-api";
import { runUnifiedSearch, type UnifiedSearchOutcome } from "../skyscanner/unified-search-runner";

export interface FlightSearchRequest {
  /** `from` / `to` are Skyscanner place codes. */
  query: FlightSearchQuery;
  maxItems: number;
  sort: SortOrder;
  /** Skyscanner market the search is priced for; its `host` is used for links. */
  market: Market;
  /** ISO 4217 code the prices come back in, e.g. `INR`; Skyscanner converts when it differs from the market's. */
  currency: string;
  /** The website search, fetched when autocomplete does not know a code exactly (e.g. `DXBA`). */
  pathAndQuery: string;
}

/** What `from` / `to` resolved to; `null` when only the search-page fallback knew the code. */
export interface RoutePlaces {
  from: Place | null;
  to: Place | null;
}

interface ResolvedRoute {
  route: RouteEntities;
  places: RoutePlaces;
}

export interface SearchTimings {
  routeLookupMs: number;
  searchMs: number;
  firstResultsMs: number | null;
  totalMs: number;
  upstreamRequests: number;
  /** Compressed KB the search API sent for the final attempt. */
  transferKb: number;
  /** Sessions the search ran on: more than 1 when it was retried after a block or a dead proxy. */
  attempts: number;
}

export interface FlightSearchResult {
  query: FlightSearchQuery;
  places: RoutePlaces;
  /** The same search on Skyscanner's website. */
  searchUrl: string;
  /** False when the deadline was reached before Skyscanner finished. */
  complete: boolean;
  counts: ItineraryCounts;
  itineraries: Itinerary[];
  timings: SearchTimings;
}

export interface FlightSearch {
  /** `log` receives one line per step (session, route lookup, each poll); defaults to a `search` logger. */
  search(request: FlightSearchRequest, log?: Logger): Promise<FlightSearchResult>;
  /** Autocomplete for the "From" (`isDestination` false) or "To" box. */
  suggestPlaces(text: string, isDestination: boolean, market: Market): Promise<Place[]>;
}

/** Skyscanner answers a poll in ~1-2 s; a request hanging past this is a dead proxy connection. */
const REQUEST_TIMEOUT_MS = 6_000;
/** Late polls of big return searches re-download 2,000+ flights (several MB) and can take ~7-10 s on a slow proxy. */
const SEARCH_REQUEST_TIMEOUT_MS = 15_000;
/** With STOP_WHEN_STABLE, stop after the first poll that adds no itineraries. */
const STABLE_POLLS = 1;
const ROUTE_LOOKUP_TIMEOUT_MS = 10_000;
const PLACES_TIMEOUT_MS = 5_000;
const ROUTE_CACHE_LIMIT = 10_000;
/** A blocked search moves to another session up to twice, while this much of the deadline is left. */
const MAX_ATTEMPTS = 3;
const MIN_RETRY_MS = 5_000;
/** New sessions run this search once (search page + create) before taking real ones. */
const WARM_UP_ROUTE = { from: "bom", to: "del" } as const;
const WARM_UP_DAYS_AHEAD = 21;

/** A 403 after some results: retried elsewhere, with the flights found so far kept in case no retry finishes. */
class BlockedMidSearchError extends SessionBlockedError {
  constructor(
    readonly partial: FlightSearchResult,
    readonly sessionId: string | undefined,
  ) {
    super("search API returned 403 mid-search");
  }
}

/** A dead proxy connection after the search was created: another session resumes it, with any flights found so far kept. */
class NetworkMidSearchError extends SessionNetworkError {
  constructor(
    readonly sessionId: string | undefined,
    readonly partial?: FlightSearchResult,
  ) {
    super("search API unreachable: network error mid-search");
  }
}

/** Where a retry picks up: the search id to resume, and how many sessions the search has used. */
interface Attempt {
  number: number;
  deadlineAt: number;
  resumeSessionId?: string;
}

export class FlightSearchService implements FlightSearch {
  private readonly routeCache = new Map<string, ResolvedRoute>();
  private readonly placeCache = new Map<string, Place[]>();

  constructor(
    private readonly pool: SessionPool,
    private readonly config: AppConfig,
  ) {}

  async search(request: FlightSearchRequest, log: Logger = createLogger("search", { timed: true })): Promise<FlightSearchResult> {
    const startedAt = performance.now();
    let challengeTried = false;
    let lastError: Error | undefined;
    let partial: FlightSearchResult | undefined;
    // The deadline covers the whole request, retries included.
    const deadlineAt = startedAt + this.config.searchDeadlineMs;
    let resumeSessionId: string | undefined;
    for (let attempt = 1; ; attempt++) {
      let session: BrowserSession;
      try {
        session = await this.pool.acquire(lastError ? Math.max(1, deadlineAt - MIN_RETRY_MS - performance.now()) : undefined);
      } catch (error) {
        if (partial) return partial;
        throw lastError ?? error;
      }
      log.info(`session ${session.id} acquired${attempt > 1 ? ` (retry ${attempt - 1})` : ""}`);
      try {
        const result = await session.run(() =>
          this.searchOnSession(session, request, startedAt, { number: attempt, deadlineAt, resumeSessionId }, log),
        );
        this.pool.recordSuccess(session);
        // A retry that ran out of time with fewer flights than the blocked attempt is worse than what we have.
        // A resumed search that ends with fewer flights (e.g. none, after a "not modified" answer) keeps the earlier ones.
        return partial && (!result.complete || result.counts.passed === 0) && result.counts.passed < partial.counts.passed ? partial : result;
      } catch (error) {
        // Blocks, network failures (e.g. a dead sticky proxy) and browser failures (crash, lost CDP
        // connection) are tied to this session: retire it and retry on a fresh one with a new IP.
        const retryable =
          error instanceof SessionBlockedError || error instanceof SessionNetworkError || error instanceof BrowserError;
        if (!retryable) {
          if (partial) return partial;
          throw error;
        }
        // A "Press & Hold" page is solved once per request, only while no other search uses the page
        // (solving navigates it); on success the same session is kept.
        // Only worth it when no other warm session exists: solving takes ~15-30 s, a retry elsewhere a few.
        if (error instanceof SessionBlockedError && error.challengeUrl && !challengeTried && !this.pool.hasOtherReadySession(session)) {
          challengeTried = true;
          const challengeUrl = error.challengeUrl;
          const solved = await this.pool.runExclusive(session, (browser) => solvePressAndHold(browser, log, challengeUrl));
          if (solved) {
            attempt--;
            continue;
          }
        }
        log.warn(`session ${session.id} failed: ${(error as Error).message}`);
        this.pool.retire(session, (error as Error).message);
        lastError = error as Error;
        if (error instanceof BlockedMidSearchError || error instanceof NetworkMidSearchError) {
          if (error.partial && error.partial.counts.passed >= (partial?.counts.passed ?? 0)) partial = error.partial;
          resumeSessionId = error.sessionId ?? resumeSessionId;
        }
        if (attempt >= MAX_ATTEMPTS || deadlineAt - performance.now() < MIN_RETRY_MS) {
          if (partial) return partial;
          throw error;
        }
      }
    }
  }

  /** Runs one search on a session that takes no work yet; throws when it is blocked, like a search would. */
  async warmUp(session: BrowserSession): Promise<void> {
    const departDate = new Date(Date.now() + WARM_UP_DAYS_AHEAD * 86_400_000).toISOString().slice(0, 10);
    const query: FlightSearchQuery = { ...WARM_UP_ROUTE, dates: [departDate], adults: 1, childAges: [], cabinClass: "ECONOMY" };
    const route = await this.lookupRouteFromPage(session, buildSearchPath(query, { from: null, to: null }), query);
    const { market, locale, currency } = this.config;
    const outcome = await runUnifiedSearch(session.browser, {
      endpoint: UNIFIED_SEARCH_ENDPOINT,
      headers: buildUnifiedSearchHeaders({ market, locale, currency }),
      body: buildUnifiedSearchBody(query, route),
      deadlineMs: REQUEST_TIMEOUT_MS,
      pollIntervalMs: REQUEST_TIMEOUT_MS,
      requestTimeoutMs: REQUEST_TIMEOUT_MS,
      stablePolls: 0,
      keep: { sort: "best", maxItems: 0 },
    });
    session.upstreamRequests += outcome.upstreamRequests;
    if (outcome.httpStatus === 403) throw new SessionBlockedError("search API returned 403");
    if (outcome.failure === "network") throw new SessionNetworkError("search API unreachable: network error");
    if (outcome.httpStatus !== 200) throw new UpstreamError(`search API returned HTTP ${outcome.httpStatus}`);
  }

  async suggestPlaces(text: string, isDestination: boolean, market: Market): Promise<Place[]> {
    const session = await this.pool.acquire();
    try {
      return await session.run(() => this.placesOnSession(session, text, isDestination, market));
    } catch (error) {
      if (error instanceof SessionBlockedError || error instanceof SessionNetworkError || error instanceof BrowserError) {
        this.pool.retire(session, (error as Error).message);
      }
      throw error;
    }
  }

  private async searchOnSession(
    session: BrowserSession,
    request: FlightSearchRequest,
    startedAt: number,
    attempt: Attempt,
    log: Logger,
  ): Promise<FlightSearchResult> {
    const lookupStartedAt = performance.now();
    const { route, places } = await this.resolveRoute(session, request, log);
    const routeLookupMs = Math.round(performance.now() - lookupStartedAt);

    const outcome = await this.runUnifiedSearch(session, route, request, attempt, log);
    this.pool.recordLatency(session, outcome.unchangedPollMs);
    const { counts, itineraries } = rankItineraries(outcome.payloadJson, request.sort, request.maxItems, `https://${request.market.host}`);
    const stoppedBy = outcome.complete ? "complete" : outcome.timedOut ? "deadline reached" : outcome.stable ? "stable" : "partial";
    log.info(
      `${stoppedBy} · ${counts.passed}/${counts.received} flights parsed in ${outcome.upstreamRequests} request${outcome.upstreamRequests === 1 ? "" : "s"} ` +
        `(${outcome.avgRequestMs} ms each) · search ${formatDuration(outcome.elapsedMs)}` +
        (outcome.firstResultsMs === null ? "" : `, first results ${formatDuration(outcome.firstResultsMs)}`),
    );
    const result: FlightSearchResult = {
      query: request.query,
      places,
      searchUrl: buildSearchUrl(`https://${request.market.host}`, request.query, places),
      complete: outcome.complete,
      counts,
      itineraries,
      timings: {
        routeLookupMs,
        searchMs: outcome.elapsedMs,
        firstResultsMs: outcome.firstResultsMs,
        totalMs: Math.round(performance.now() - startedAt),
        upstreamRequests: outcome.upstreamRequests,
        transferKb: Math.round(outcome.transferBytes / 1024),
        attempts: attempt.number,
      },
    };
    if (outcome.httpStatus === 403) throw new BlockedMidSearchError(result, outcome.resumeSessionId);
    if (outcome.failure === "network") throw new NetworkMidSearchError(outcome.resumeSessionId, result);
    return result;
  }

  /** Place codes map to the same entities forever, so routes are cached by code. */
  private async resolveRoute(session: BrowserSession, request: FlightSearchRequest, log: Logger): Promise<ResolvedRoute> {
    const { query, pathAndQuery } = request;
    const cacheKey = `${query.from}|${query.to}`.toUpperCase();
    const cached = this.routeCache.get(cacheKey);
    if (cached) {
      log.info(`route ${query.from}→${query.to} cached`);
      return cached;
    }
    const lookupStartedAt = performance.now();

    const [from, to] = await Promise.all([
      this.placesOnSession(session, query.from, false, request.market).then((places) => pickPlace(places, query.from)),
      this.placesOnSession(session, query.to, true, request.market).then((places) => pickPlace(places, query.to)),
    ]);

    let resolved: ResolvedRoute;
    if (from && to && from.entityId === to.entityId) throw new PlaceNotFoundError("`from` and `to` are the same place");
    if (from && to) {
      resolved = {
        route: {
          originEntityId: from.entityId,
          destinationEntityId: to.entityId,
          destinationCityEntityId: to.type === "city" ? to.entityId : undefined,
        },
        places: { from, to },
      };
    } else {
      // Codes autocomplete does not return exactly (e.g. `NYCA`, `DXBA`): the search page knows them.
      resolved = { route: await this.lookupRouteFromPage(session, pathAndQuery, query), places: { from: from ?? null, to: to ?? null } };
    }

    if (this.routeCache.size >= ROUTE_CACHE_LIMIT) this.routeCache.clear();
    this.routeCache.set(cacheKey, resolved);
    const label = (text: string, place: Place | null) => (place ? `${text}=${place.name} (${place.code}, ${place.type})` : text);
    log.info(
      `places resolved · ${label(query.from, resolved.places.from)} → ${label(query.to, resolved.places.to)} ` +
        `in ${formatDuration(performance.now() - lookupStartedAt)}`,
    );
    return resolved;
  }

  /** Autocomplete suggestions for `text`; blocks and network failures are the session's, like a search. */
  private async placesOnSession(session: BrowserSession, text: string, isDestination: boolean, market: Market): Promise<Place[]> {
    const cacheKey = `${market.code}|${market.locale}|${isDestination ? "to" : "from"}|${text.trim().toLowerCase()}`;
    const cached = this.placeCache.get(cacheKey);
    if (cached) return cached;
    session.upstreamRequests++;
    const result = await session.browser.evaluate<AutosuggestResult>(
      toPageExpression(autosuggestInPage, { market: market.code, locale: market.locale, text: text.trim(), isDestination, timeoutMs: PLACES_TIMEOUT_MS }),
    );
    if (result.failure === "network") throw new SessionNetworkError("place autocomplete failed: network error");
    if (result.failure === "timeout") throw new SessionNetworkError(`place autocomplete timed out after ${PLACES_TIMEOUT_MS} ms`);
    // Autocomplete answers some inputs (e.g. `NYCA`) with 403 even on healthy sessions: treat it as
    // "no suggestions" (not cached), so codes fall back to the search page, which detects real blocks.
    if (result.status === 403) return [];
    if (result.status !== 200 || result.failure) {
      throw new UpstreamError(`place autocomplete returned HTTP ${result.status}${result.failure ? ` (${result.failure})` : ""}`);
    }
    const places = normalizePlaces(result.places);
    if (this.placeCache.size >= ROUTE_CACHE_LIMIT) this.placeCache.clear();
    this.placeCache.set(cacheKey, places);
    return places;
  }

  /** Fallback for URL codes autocomplete does not know exactly: the search page's own entity ids. */
  private async lookupRouteFromPage(session: BrowserSession, pathAndQuery: string, query: FlightSearchQuery): Promise<RouteEntities> {
    session.upstreamRequests++;
    const lookup = await session.browser.evaluate<RouteLookupResult>(
      toPageExpression(lookupRouteEntitiesInPage, { pathAndQuery, timeoutMs: ROUTE_LOOKUP_TIMEOUT_MS }),
    );
    if (lookup.failure === "timeout") throw new UpstreamError(`route lookup timed out after ${ROUTE_LOOKUP_TIMEOUT_MS} ms`);
    if (lookup.failure === "network") throw new SessionNetworkError("route lookup failed: network error");
    if (isChallengeUrl(lookup.finalUrl)) throw new SessionBlockedError("search page challenged", lookup.finalUrl);
    if (lookup.status === 403) throw new SessionBlockedError("search page returned 403");
    if (lookup.status === 404) throw new PlaceNotFoundError(`unknown place code "${query.from}" or "${query.to}"`);
    if (lookup.status !== 200) throw new UpstreamError(`search page returned HTTP ${lookup.status}`);
    if (!lookup.originEntityId || !lookup.destinationEntityId) {
      throw new PlaceNotFoundError(`could not resolve places "${query.from}" / "${query.to}" (HTTP ${lookup.status})`);
    }
    return {
      originEntityId: lookup.originEntityId,
      destinationEntityId: lookup.destinationEntityId,
      destinationCityEntityId: lookup.destinationCityEntityId,
    };
  }

  private async runUnifiedSearch(
    session: BrowserSession,
    route: RouteEntities,
    request: FlightSearchRequest,
    attempt: Attempt,
    log: Logger,
  ): Promise<UnifiedSearchOutcome> {
    const { firstPollOneWayMs, firstPollReturnMs, pollIntervalMs, pollAfterChangeMs } = this.config;
    const { currency, market, query } = request;
    const run = (resumeSessionId: string | undefined) =>
      runUnifiedSearch(
        session.browser,
        {
          endpoint: UNIFIED_SEARCH_ENDPOINT,
          headers: buildUnifiedSearchHeaders({ market: market.code, locale: market.locale, currency }),
          body: buildUnifiedSearchBody(query, route),
          deadlineMs: Math.max(1, Math.round(attempt.deadlineAt - performance.now())),
          pollIntervalMs,
          pollAfterChangeMs,
          firstPollDelayMs: query.dates.length > 1 ? firstPollReturnMs : firstPollOneWayMs,
          requestTimeoutMs: SEARCH_REQUEST_TIMEOUT_MS,
          stablePolls: this.config.stopWhenStable ? STABLE_POLLS : 0,
          keep: { sort: request.sort, maxItems: request.maxItems },
          resumeSessionId,
        },
        ({ step, status, resultCount, newResults }) => {
          const label = step > 1 ? `poll ${step}` : resumeSessionId ? "search resumed" : "search created";
          const delta = step === 1 ? "" : ` (+${newResults})`;
          log.info(`${label} · found ${resultCount} flights${delta} · ${status ?? "unknown"}`);
        },
      );
    let outcome = await run(attempt.resumeSessionId);
    // A search id Skyscanner no longer knows: start the search again on this session.
    if (attempt.resumeSessionId && outcome.upstreamRequests === 1 && outcome.httpStatus !== 200 && outcome.httpStatus !== 403) {
      log.warn(`resume failed with HTTP ${outcome.httpStatus}; searching again`);
      session.upstreamRequests += outcome.upstreamRequests;
      outcome = await run(undefined);
    }
    if (outcome.httpStatus !== 200 || outcome.failure) {
      log.warn(`search API stopped: HTTP ${outcome.httpStatus}${outcome.failure ? ` (${outcome.failure})` : ""}`);
    }
    session.upstreamRequests += outcome.upstreamRequests;

    if (outcome.httpStatus === 403) {
      // Blocked before any results: retry elsewhere. Blocked mid-search: the caller retries with the partial list kept.
      if (outcome.resultCount === 0) throw new SessionBlockedError("search API returned 403");
    } else if (outcome.failure === "malformed") {
      // Skyscanner's fault, not the session's: keep the session and any results already merged.
      if (outcome.resultCount === 0) throw new UpstreamError("search API returned invalid JSON");
    } else if (outcome.failure === "network") {
      // A dead proxy connection mid-search leaves a partial list; a fresh session usually completes it.
      // With flights found, the caller builds the partial result and throws `NetworkMidSearchError` with it.
      if (!outcome.resumeSessionId) throw new SessionNetworkError("search API unreachable: network error");
      if (outcome.resultCount === 0) throw new NetworkMidSearchError(outcome.resumeSessionId);
    } else if (outcome.httpStatus !== 200) {
      throw new UpstreamError(`search API returned HTTP ${outcome.httpStatus}`);
    } else if (outcome.timedOut && outcome.resultCount === 0) {
      throw new UpstreamError(`search returned no results within ${this.config.searchDeadlineMs} ms`);
    }
    return outcome;
  }
}
