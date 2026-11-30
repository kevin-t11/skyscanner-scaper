/**
 * Skyscanner markets. A search is priced for the market sent in its `x-skyscanner-market` header,
 * not for the site the browser is on, so one pool of `.co.in` browsers serves every country.
 * Market codes are ISO country codes, except that Skyscanner uses `UK` for the United Kingdom.
 */

export interface Market {
  /** Skyscanner market code, e.g. `IN`, `US`, `UK`. */
  code: string;
  /** The market's own website; search and booking links point here. */
  host: string;
  /** ISO 4217 currency the market's own site prices in. */
  currency: string;
  locale: string;
}

/**
 * Every market with its site, currency and locale, from Skyscanner's culture data
 * (`/g/culture-data-service/dataservices/culture/markets/v2.0`). Site `de` is www.skyscanner.de;
 * hosts with their own prefix (gr.skyscanner.com, www.tianxun.com) are written in full.
 */
// prettier-ignore
const MARKETS: Record<string, [site: string, currency: string, locale: string]> = {
  AD: ["net", "EUR", "ca-ES"], AE: ["ae", "AED", "en-US"], AF: ["net", "AFN", "en-GB"], AG: ["net", "XCD", "en-GB"],
  AI: ["net", "XCD", "en-GB"], AL: ["net", "ALL", "en-GB"], AM: ["net", "AMD", "ru-RU"], AO: ["net", "AOA", "pt-PT"],
  AQ: ["net", "USD", "en-GB"], AR: ["com.ar", "ARS", "es-AR"], AS: ["net", "USD", "en-GB"],
  AT: ["at", "EUR", "de-DE"], AU: ["com.au", "AUD", "en-AU"], AW: ["net", "AWG", "en-GB"],
  AZ: ["net", "AZN", "en-GB"], BA: ["net", "BAM", "en-GB"], BB: ["net", "BBD", "en-GB"], BD: ["net", "BDT", "en-GB"],
  BE: ["net", "EUR", "nl-NL"], BF: ["net", "XOF", "en-GB"], BG: ["net", "EUR", "bg-BG"], BH: ["net", "BHD", "en-GB"],
  BI: ["net", "BIF", "en-GB"], BJ: ["net", "XOF", "en-GB"], BL: ["net", "EUR", "en-GB"], BM: ["com", "BMD", "en-GB"],
  BN: ["net", "BND", "en-GB"], BO: ["www.espanol.skyscanner.com", "BOB", "es-MX"], BQ: ["net", "USD", "en-GB"],
  BR: ["com.br", "BRL", "pt-BR"], BS: ["net", "BSD", "en-GB"], BT: ["net", "BTN", "en-GB"],
  BW: ["net", "BWP", "en-GB"], BY: ["net", "BYN", "ru-RU"], BZ: ["com", "BZD", "en-GB"], CA: ["ca", "CAD", "en-CA"],
  CC: ["net", "AUD", "en-GB"], CD: ["net", "CDF", "en-GB"], CF: ["net", "XAF", "en-GB"], CG: ["net", "XAF", "en-GB"],
  CH: ["ch", "CHF", "de-DE"], CI: ["fr", "XOF", "fr-FR"], CK: ["net", "NZD", "en-GB"],
  CL: ["www.espanol.skyscanner.com", "CLP", "es-MX"], CM: ["net", "XAF", "en-GB"],
  CN: ["www.tianxun.com", "CNY", "zh-CN"], CO: ["com.co", "COP", "es-CO"],
  CR: ["www.espanol.skyscanner.com", "CRC", "es-MX"], CU: ["www.espanol.skyscanner.com", "CUP", "es-MX"],
  CV: ["net", "CVE", "en-GB"], CW: ["net", "XCG", "en-GB"], CX: ["net", "AUD", "en-GB"], CY: ["net", "EUR", "el-GR"],
  CZ: ["cz", "CZK", "cs-CZ"], DE: ["de", "EUR", "de-DE"], DJ: ["net", "DJF", "en-GB"], DK: ["dk", "DKK", "da-DK"],
  DM: ["net", "XCD", "en-GB"], DO: ["www.espanol.skyscanner.com", "DOP", "es-MX"], DZ: ["net", "DZD", "fr-FR"],
  EC: ["www.espanol.skyscanner.com", "USD", "es-MX"], EE: ["net", "EUR", "en-GB"], EG: ["com.eg", "EGP", "en-GB"],
  ER: ["net", "ERN", "en-GB"], ES: ["es", "EUR", "es-ES"], ET: ["net", "ETB", "en-GB"], FI: ["fi", "EUR", "fi-FI"],
  FJ: ["net", "FJD", "en-GB"], FK: ["net", "GBP", "en-GB"], FM: ["net", "USD", "en-GB"], FO: ["net", "DKK", "en-GB"],
  FR: ["fr", "EUR", "fr-FR"], GA: ["net", "XAF", "en-GB"], GD: ["net", "XCD", "en-GB"], GE: ["net", "GEL", "en-GB"],
  GF: ["fr", "EUR", "fr-FR"], GG: ["gg", "GBP", "en-GB"], GH: ["net", "GHS", "en-GB"], GI: ["net", "GIP", "en-GB"],
  GL: ["net", "DKK", "en-GB"], GM: ["net", "GMD", "en-GB"], GN: ["net", "GNF", "en-GB"], GP: ["fr", "EUR", "fr-FR"],
  GQ: ["net", "XAF", "en-GB"], GR: ["gr.skyscanner.com", "EUR", "el-GR"], GS: ["net", "GBP", "en-GB"],
  GT: ["www.espanol.skyscanner.com", "GTQ", "es-MX"], GU: ["net", "USD", "en-GB"], GW: ["net", "GNF", "en-GB"],
  GY: ["com", "GYD", "en-GB"], HK: ["com.hk", "HKD", "zh-TW"], HN: ["www.espanol.skyscanner.com", "HNL", "es-MX"],
  HR: ["hr", "EUR", "hr-HR"], HT: ["net", "HTG", "en-GB"], HU: ["hu", "HUF", "hu-HU"], ID: ["co.id", "IDR", "id-ID"],
  IE: ["ie", "EUR", "en-GB"], IL: ["co.il", "USD", "en-US"], IN: ["co.in", "INR", "en-GB"],
  IQ: ["net", "IQD", "en-GB"], IR: ["net", "IRR", "en-GB"], IS: ["net", "ISK", "en-GB"], IT: ["it", "EUR", "it-IT"],
  JM: ["net", "JMD", "en-GB"], JO: ["net", "JOD", "en-GB"], JP: ["jp", "JPY", "ja-JP"], KE: ["net", "KES", "en-GB"],
  KG: ["net", "KGS", "ru-RU"], KH: ["net", "KHR", "en-GB"], KI: ["net", "AUD", "en-GB"], KM: ["net", "KMF", "en-GB"],
  KN: ["net", "XCD", "en-GB"], KP: ["net", "KPW", "en-GB"], KR: ["co.kr", "KRW", "ko-KR"],
  KW: ["net", "KWD", "ar-AE"], KY: ["net", "KYD", "en-GB"], KZ: ["net", "KZT", "ru-RU"], LA: ["net", "LAK", "en-GB"],
  LB: ["net", "LBP", "ar-AE"], LC: ["net", "XCD", "en-GB"], LI: ["net", "CHF", "de-DE"], LK: ["net", "LKR", "en-GB"],
  LR: ["net", "LRD", "en-GB"], LS: ["net", "LSL", "en-GB"], LT: ["net", "EUR", "en-GB"], LU: ["net", "EUR", "en-GB"],
  LV: ["net", "EUR", "en-GB"], LY: ["net", "LYD", "en-GB"], MA: ["fr", "EUR", "fr-FR"], MC: ["net", "EUR", "en-GB"],
  MD: ["net", "MDL", "en-GB"], ME: ["net", "EUR", "en-GB"], MG: ["net", "MGA", "en-GB"], MH: ["net", "USD", "en-GB"],
  MK: ["net", "MKD", "en-GB"], ML: ["net", "XOF", "en-GB"], MM: ["net", "MMK", "en-GB"], MN: ["net", "MNT", "en-GB"],
  MO: ["net", "MOP", "zh-TW"], MP: ["net", "USD", "en-GB"], MQ: ["fr", "EUR", "fr-FR"], MR: ["net", "MRU", "en-GB"],
  MS: ["net", "XCD", "en-GB"], MT: ["net", "EUR", "en-GB"], MU: ["net", "MUR", "en-GB"], MV: ["net", "MVR", "en-GB"],
  MW: ["net", "MWK", "en-GB"], MX: ["com.mx", "MXN", "es-MX"], MY: ["com.my", "MYR", "en-GB"],
  MZ: ["net", "MZN", "en-GB"], NA: ["net", "NAD", "en-GB"], NC: ["net", "XPF", "en-GB"], NE: ["net", "XOF", "en-GB"],
  NG: ["net", "NGN", "en-GB"], NI: ["www.espanol.skyscanner.com", "NIO", "es-MX"], NL: ["nl", "EUR", "nl-NL"],
  NO: ["no", "NOK", "nb-NO"], NP: ["net", "NPR", "en-GB"], NR: ["net", "AUD", "en-GB"], NU: ["net", "NZD", "en-GB"],
  NZ: ["co.nz", "NZD", "en-GB"], OM: ["net", "OMR", "en-GB"], PA: ["www.espanol.skyscanner.com", "PAB", "es-MX"],
  PE: ["www.espanol.skyscanner.com", "PEN", "es-MX"], PF: ["fr", "XPF", "fr-FR"], PG: ["net", "PGK", "en-GB"],
  PH: ["com.ph", "PHP", "en-GB"], PK: ["pk", "PKR", "en-GB"], PL: ["pl", "PLN", "pl-PL"], PM: ["net", "EUR", "en-GB"],
  PR: ["www.espanol.skyscanner.com", "USD", "es-MX"], PS: ["net", "USD", "en-US"], PT: ["pt", "EUR", "pt-PT"],
  PW: ["net", "USD", "en-GB"], PY: ["www.espanol.skyscanner.com", "PYG", "es-MX"], QA: ["qa", "QAR", "en-GB"],
  RE: ["fr", "EUR", "fr-FR"], RO: ["ro", "RON", "ro-RO"], RS: ["net", "RSD", "en-GB"],
  RU: ["ru.skyscanner.com", "RUB", "ru-RU"], RW: ["net", "RWF", "en-GB"], SA: ["com.sa", "SAR", "ar-AE"],
  SB: ["net", "SBD", "en-GB"], SC: ["net", "SCR", "en-GB"], SD: ["net", "SDG", "en-GB"], SE: ["se", "SEK", "sv-SE"],
  SG: ["com.sg", "SGD", "en-GB"], SH: ["net", "SHP", "en-GB"], SI: ["net", "EUR", "en-GB"],
  SK: ["sk", "EUR", "sk-SK"], SL: ["net", "SLE", "en-GB"], SN: ["fr", "XOF", "fr-FR"], SO: ["net", "SOS", "en-GB"],
  SR: ["net", "SRD", "en-GB"], SS: ["net", "SDG", "en-GB"], ST: ["net", "STN", "en-GB"],
  SV: ["www.espanol.skyscanner.com", "USD", "es-MX"], SX: ["net", "XCG", "en-GB"], SY: ["net", "SYP", "en-GB"],
  SZ: ["net", "SZL", "en-GB"], TC: ["net", "USD", "en-GB"], TD: ["net", "XAF", "en-GB"], TG: ["net", "XOF", "en-GB"],
  TH: ["co.th", "THB", "th-TH"], TJ: ["net", "TJS", "en-GB"], TL: ["net", "USD", "en-GB"],
  TM: ["net", "TMT", "en-GB"], TN: ["fr", "EUR", "fr-FR"], TO: ["net", "TOP", "en-GB"],
  TR: ["com.tr", "TRY", "tr-TR"], TT: ["net", "TTD", "en-GB"], TV: ["net", "AUD", "en-GB"],
  TW: ["com.tw", "TWD", "zh-TW"], TZ: ["net", "TZS", "en-GB"], UA: ["com.ua", "UAH", "uk-UA"],
  UG: ["net", "UGX", "en-GB"], UK: ["net", "GBP", "en-GB"], US: ["com", "USD", "en-US"],
  UY: ["www.espanol.skyscanner.com", "USD", "es-MX"], UZ: ["net", "UZS", "en-GB"], VA: ["net", "EUR", "it-IT"],
  VC: ["net", "XCD", "en-GB"], VE: ["www.espanol.skyscanner.com", "USD", "es-MX"], VG: ["net", "USD", "en-GB"],
  VI: ["net", "USD", "en-GB"], VN: ["com.vn", "VND", "vi-VN"], VU: ["net", "VUV", "en-GB"],
  WF: ["net", "XPF", "en-GB"], WS: ["net", "WST", "en-GB"], XK: ["net", "EUR", "en-GB"], YE: ["net", "YER", "en-GB"],
  YT: ["net", "EUR", "en-GB"], ZA: ["co.za", "ZAR", "en-GB"], ZM: ["net", "ZMW", "en-GB"],
  ZW: ["net", "USD", "en-GB"],
};

/** Skyscanner's locales; `locale` must be one of these. */
// prettier-ignore
export const LOCALES = new Set([
  "ar-AE", "az-AZ", "bg-BG", "ca-ES", "cs-CZ", "da-DK", "de-DE", "el-GR", "en-AU", "en-CA", "en-GB", "en-GG", "en-US",
  "es-AR", "es-CO", "es-ES", "es-MX", "et-EE", "fi-FI", "fr-CA", "fr-FR", "he-IL", "hi-IN", "hr-HR", "hu-HU", "id-ID",
  "it-IT", "ja-JP", "ko-KR", "lt-LT", "lv-LV", "ms-MY", "nb-NO", "nl-NL", "pl-PL", "pt-BR", "pt-PT", "ro-RO", "ru-RU",
  "sk-SK", "sv-SE", "th-TH", "tl-PH", "tr-TR", "uk-UA", "vi-VN", "zh-CN", "zh-HK", "zh-SG", "zh-TW",
]);

/** Markets that share a site; a link from that site belongs to its main market. */
const SITE_MAIN_MARKET: Record<string, string> = {
  "www.skyscanner.net": "UK",
  "www.skyscanner.co.uk": "UK",
  "www.skyscanner.com": "US",
  "www.skyscanner.fr": "FR",
  "www.espanol.skyscanner.com": "MX",
};

/** The international site's market, for countries Skyscanner has no market for (e.g. Jersey). */
const INTERNATIONAL_MARKET = "UK";
const REGION_NAMES = new Intl.DisplayNames("en", { type: "region" });

/** Normalizes a market or country code (`gb` → `UK`); `null` when it is not a country. */
export function marketCode(value: string): string | null {
  const code = value.trim().toUpperCase();
  const market = code === "GB" ? "UK" : code;
  if (Object.hasOwn(MARKETS, market)) return market;
  // Two letters, not user-assigned (AA, QM-QZ, XA-XZ, ZZ) or a grouping (EU, EZ, UN).
  const isCountry = /^[A-Z]{2}$/.test(code) && !/^(AA|Q[M-Z]|X[A-Z]|ZZ|EU|EZ|UN)$/.test(code) && REGION_NAMES.of(code) !== code;
  return isCountry ? INTERNATIONAL_MARKET : null;
}

/** The market for a code returned by `marketCode`. */
export function marketFor(code: string): Market {
  const [site, currency, locale] = MARKETS[code]!;
  const host = /skyscanner\.|tianxun/.test(site) ? site : `www.skyscanner.${site}`;
  return { code, host, currency, locale };
}

/** The market a link from `hostname` belongs to, e.g. `www.skyscanner.ae` → AE. */
export function marketForHost(hostname: string): Market | null {
  const host = hostname.toLowerCase().replace(/^(?!www\.|[a-z]{2}\.skyscanner\.)/, "www.");
  const code = SITE_MAIN_MARKET[host] ?? Object.keys(MARKETS).find((market) => marketFor(market).host === host);
  if (code) return marketFor(code);
  // Other country domains, e.g. www.skyscanner.gr (GR's main site is gr.skyscanner.com).
  const country = /^www\.skyscanner\.(?:com?\.)?([a-z]{2})$/.exec(host)?.[1]?.toUpperCase();
  return country && Object.hasOwn(MARKETS, country) ? marketFor(country) : null;
}
