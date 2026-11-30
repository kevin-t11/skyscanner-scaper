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

const DEFAULT_LOCALE = "en-GB";
/** Skyscanner's international site, for markets without their own. */
const INTERNATIONAL_HOST = "www.skyscanner.net";
const EURO = ["AT", "BE", "CY", "DE", "EE", "ES", "FI", "FR", "GR", "HR", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PT", "SI", "SK"];

/** Each country's currency (all markets) and its own Skyscanner domain (where there is one). */
const COUNTRIES: Record<string, [currency: string, domain?: string]> = {
  ...Object.fromEntries(EURO.map((country) => [country, ["EUR"]])),
  AT: ["EUR", "at"], BE: ["EUR", "be"], DE: ["EUR", "de"], ES: ["EUR", "es"], FI: ["EUR", "fi"], FR: ["EUR", "fr"],
  GR: ["EUR", "gr"], IE: ["EUR", "ie"], IT: ["EUR", "it"], NL: ["EUR", "nl"], PT: ["EUR", "pt"],
  IN: ["INR", "co.in"], US: ["USD", "com"], UK: ["GBP", "net"], CA: ["CAD", "ca"], AU: ["AUD", "com.au"],
  NZ: ["NZD", "co.nz"], SG: ["SGD", "com.sg"], MY: ["MYR", "com.my"], PH: ["PHP", "com.ph"], ID: ["IDR", "co.id"],
  TH: ["THB", "co.th"], VN: ["VND", "com.vn"], HK: ["HKD", "com.hk"], TW: ["TWD", "com.tw"], JP: ["JPY", "jp"],
  KR: ["KRW", "co.kr"], CN: ["CNY", "cn"], AE: ["AED", "ae"], SA: ["SAR", "com.sa"], QA: ["QAR", "qa"],
  KW: ["KWD"], OM: ["OMR"], BH: ["BHD"], IL: ["ILS", "co.il"], TR: ["TRY", "com.tr"], EG: ["EGP", "com.eg"],
  ZA: ["ZAR", "co.za"], PK: ["PKR", "com.pk"], BD: ["BDT", "com.bd"], LK: ["LKR"], NP: ["NPR"],
  CH: ["CHF", "ch"], PL: ["PLN", "pl"], SE: ["SEK", "se"], DK: ["DKK", "dk"], NO: ["NOK", "no"], CZ: ["CZK", "cz"],
  HU: ["HUF", "hu"], RO: ["RON", "ro"], UA: ["UAH", "ua"], MX: ["MXN", "com.mx"], BR: ["BRL", "com.br"],
  AR: ["ARS", "com.ar"], CL: ["CLP", "cl"], CO: ["COP", "com.co"], PE: ["PEN", "pe"],
};

const REGION_NAMES = new Intl.DisplayNames("en", { type: "region" });

/** Normalizes a country or market code (`gb` → `UK`); `null` when it is not a country. */
export function marketCode(value: string): string | null {
  const code = value.trim().toUpperCase();
  if (code === "UK" || code === "GB") return "UK";
  // Two letters, not user-assigned (AA, QM-QZ, XA-XZ, ZZ) or a grouping (EU, EZ, UN).
  if (!/^[A-Z]{2}$/.test(code) || /^(AA|Q[M-Z]|X[A-Z]|ZZ|EU|EZ|UN)$/.test(code)) return null;
  try {
    return REGION_NAMES.of(code) === code ? null : code;
  } catch {
    return null;
  }
}

/** The market for a normalized code; countries not listed price in USD on the international site. */
export function marketFor(code: string): Market {
  const [currency, domain] = COUNTRIES[code] ?? ["USD"];
  return {
    code,
    host: domain ? `www.skyscanner.${domain}` : INTERNATIONAL_HOST,
    currency,
    locale: code === "US" ? "en-US" : DEFAULT_LOCALE,
  };
}

/** The market whose own site is `hostname`, e.g. `www.skyscanner.ae` → AE. */
export function marketForHost(hostname: string): Market | null {
  const host = hostname.toLowerCase().replace(/^(www\.)?/, "www.");
  const code = Object.keys(COUNTRIES).find((country) => marketFor(country).host === host);
  return code ? marketFor(code) : null;
}
