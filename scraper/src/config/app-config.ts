/**
 * Runtime configuration. Only what changes between machines comes from the `.env` file
 * (`PROXY_URL`, `PROXY_SLOTS`, `FALLBACK_PROXY_URL`, `PORT`, `POOL_SIZE`, `API_KEY`, `LOGGING`, optional `CHROME_PATH`);
 * everything else is a fixed setting below.
 */
import { existsSync } from "node:fs";
import { parseLoggingEnabled } from "../utils/logger";
import { readDotEnv } from "./dotenv";

/**
 * The Skyscanner site every browser sits on, and the default market for requests without `market`.
 * Each request picks its own market, currency and locale (see `markets.ts`); the site does not change prices.
 */
export const SKYSCANNER_SITE = {
  host: "www.skyscanner.co.in",
  market: "IN",
  locale: "en-GB",
  currency: "INR",
} as const;

// Other Skyscanner sites (from the "International Sites" selector). Some redirect proxy IPs to another
// country's site (e.g. .com → .fr), which the pool rejects; .co.in does not.
// Skyscanner uses "UK" (not "GB") as the United Kingdom market code.
// { host: "www.skyscanner.co.in", market: "IN", locale: "en-GB", currency: "INR" } // India
// { host: "www.skyscanner.com", market: "US", locale: "en-US", currency: "USD" } // USA
// { host: "www.skyscanner.net", market: "UK", locale: "en-GB", currency: "GBP" } // United Kingdom
// { host: "www.skyscanner.com.au", market: "AU", locale: "en-GB", currency: "AUD" } // Australia
// { host: "www.skyscanner.co.nz", market: "NZ", locale: "en-GB", currency: "NZD" } // New Zealand
// { host: "www.skyscanner.com.sg", market: "SG", locale: "en-GB", currency: "SGD" } // Singapore
// { host: "www.skyscanner.com.my", market: "MY", locale: "en-GB", currency: "MYR" } // Malaysia
// { host: "www.skyscanner.com.ph", market: "PH", locale: "en-GB", currency: "PHP" } // Philippines
// { host: "www.skyscanner.ae", market: "AE", locale: "en-GB", currency: "AED" } // United Arab Emirates
// { host: "www.skyscanner.co.id", market: "ID", locale: "id-ID", currency: "IDR" } // Indonesia
// { host: "www.skyscanner.co.th", market: "TH", locale: "th-TH", currency: "THB" } // Thailand
// { host: "www.skyscanner.com.vn", market: "VN", locale: "vi-VN", currency: "VND" } // Vietnam
// { host: "www.skyscanner.com.hk", market: "HK", locale: "zh-HK", currency: "HKD" } // Hong Kong
// { host: "www.skyscanner.com.tw", market: "TW", locale: "zh-TW", currency: "TWD" } // Taiwan
// { host: "www.skyscanner.jp", market: "JP", locale: "ja-JP", currency: "JPY" } // Japan
// { host: "www.skyscanner.co.kr", market: "KR", locale: "ko-KR", currency: "KRW" } // South Korea
// { host: "www.skyscanner.com.mx", market: "MX", locale: "es-MX", currency: "MXN" } // Mexico

/**
 * Upper bound for one request, retries included; partial results are returned after it.
 * Big return searches need ~20-35 s to reach `complete`, more after a retry.
 */
const SEARCH_DEADLINE_MS = 60_000;

/**
 * A poll re-downloads every flight found so far (1-2 MB for big returns), but only when something
 * changed since the last poll; otherwise Skyscanner answers `incomplete_not_modified` in ~0.4 KB.
 * So polls come every 750 ms while nothing changes (catching `complete` fast), and 3 s after a poll
 * that brought flights, so more of them arrive in one download. Waits count from the previous response.
 */
const FIRST_POLL_ONE_WAY_MS = 4_000;
const FIRST_POLL_RETURN_MS = 10_000;
const POLL_INTERVAL_MS = 750;
const POLL_AFTER_CHANGE_MS = 3_000;

/** Where each `/url` response is saved as JSON. */
const OUTPUT_DIR = "output";

/** Used when `CHROME_PATH` is not set: the first one that exists. */
const CHROME_CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

export interface AppConfig {
  port: number;
  /** Always localhost: every search spends proxy bandwidth, so the API is not exposed. */
  hostname: string;
  /** When set, `/url` requires `x-api-key: <apiKey>`. */
  apiKey: string | undefined;
  /** Browser sessions in the pool (one Chrome and one sticky proxy IP each). */
  poolSize: number;
  /** `http://user:pass@host:port`; `{session}` is replaced with a per-browser id, `{slot}` with 1…`proxySlots`. */
  proxyUrl: string | undefined;
  /** Fixed IPs behind `{slot}`; each browser takes a free one. 0 when `proxyUrl` has no `{slot}`. */
  proxySlots: number;
  /** Used when every `{slot}` IP is busy or cooling down after a block (e.g. the residential proxy). */
  fallbackProxyUrl: string | undefined;
  /** Searches a browser serves before it moves to the next `{slot}` IP; 0 = never. Spreads load across the list. */
  proxyRotateAfter: number;
  /** Search API requests a browser makes before it moves to the next IP; PerimeterX blocks one after ~100. 0 = never. */
  sessionMaxRequests: number;
  chromePath: string;
  /** Always false: Skyscanner's search API blocks headless Chrome. */
  headless: boolean;
  skyscannerHost: string;
  market: string;
  locale: string;
  currency: string;
  searchDeadlineMs: number;
  /** Wait after the search is created before the first poll; one-way and return searches differ. */
  firstPollOneWayMs: number;
  firstPollReturnMs: number;
  pollIntervalMs: number;
  /** Wait after a poll that brought new flights. */
  pollAfterChangeMs: number;
  outputDir: string;
  /** `LOGGING=enabled|disabled`; default enabled. */
  loggingEnabled: boolean;
  /** `STOP_WHEN_STABLE=enabled|disabled`; default disabled: wait for Skyscanner's `complete` (full results). */
  stopWhenStable: boolean;
}

type Env = Record<string, string | undefined>;

const positiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const nonNegativeInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

const findChrome = () =>
  CHROME_CANDIDATES.find((path) => existsSync(path)) ?? "google-chrome";

/** Settings come only from `.env` in the working directory; shell and systemd variables are ignored. */
export function loadAppConfig(env: Env = readDotEnv()): AppConfig {
  return {
    port: positiveInt(env.PORT, 8000),
    hostname: "127.0.0.1",
    apiKey: env.API_KEY || undefined,
    poolSize: positiveInt(env.POOL_SIZE, 1),
    proxyUrl: env.PROXY_URL || undefined,
    proxySlots: env.PROXY_URL?.includes("{slot}") ? positiveInt(env.PROXY_SLOTS, 10) : 0,
    fallbackProxyUrl: env.FALLBACK_PROXY_URL || undefined,
    proxyRotateAfter: positiveInt(env.PROXY_ROTATE_AFTER, 0),
    sessionMaxRequests: nonNegativeInt(env.SESSION_MAX_REQUESTS, 80),
    chromePath: env.CHROME_PATH || findChrome(),
    headless: false,
    skyscannerHost: SKYSCANNER_SITE.host,
    market: SKYSCANNER_SITE.market,
    locale: SKYSCANNER_SITE.locale,
    currency: SKYSCANNER_SITE.currency,
    searchDeadlineMs: positiveInt(env.SEARCH_DEADLINE_MS, SEARCH_DEADLINE_MS),
    firstPollOneWayMs: positiveInt(env.FIRST_POLL_ONE_WAY_MS, FIRST_POLL_ONE_WAY_MS),
    firstPollReturnMs: positiveInt(env.FIRST_POLL_RETURN_MS, FIRST_POLL_RETURN_MS),
    pollIntervalMs: positiveInt(env.POLL_INTERVAL_MS, POLL_INTERVAL_MS),
    pollAfterChangeMs: positiveInt(env.POLL_AFTER_CHANGE_MS, POLL_AFTER_CHANGE_MS),
    outputDir: OUTPUT_DIR,
    loggingEnabled: parseLoggingEnabled(env.LOGGING),
    stopWhenStable: ["enabled", "true", "on", "1"].includes((env.STOP_WHEN_STABLE ?? "").trim().toLowerCase()),
  };
}
