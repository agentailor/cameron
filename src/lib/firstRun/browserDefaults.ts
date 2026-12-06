/** Pure: what a browser's own settings suggest for the two first-run fields. */

// Intl has no region→currency lookup, so the common ones are listed; the rest use the fallback.
const EURO = [
  "AT",
  "BE",
  "CY",
  "DE",
  "EE",
  "ES",
  "FI",
  "FR",
  "GR",
  "HR",
  "IE",
  "IT",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "PT",
  "SI",
  "SK",
];
const BY_REGION: Record<string, string> = {
  ...Object.fromEntries(EURO.map((r) => [r, "EUR"])),
  US: "USD",
  GB: "GBP",
  CA: "CAD",
  AU: "AUD",
  NZ: "NZD",
  JP: "JPY",
  CH: "CHF",
  SE: "SEK",
  NO: "NOK",
  DK: "DKK",
  PL: "PLN",
  CZ: "CZK",
  HU: "HUF",
  RO: "RON",
  IN: "INR",
  CN: "CNY",
  HK: "HKD",
  SG: "SGD",
  KR: "KRW",
  BR: "BRL",
  MX: "MXN",
  ZA: "ZAR",
  TR: "TRY",
  IL: "ILS",
  AE: "AED",
  SA: "SAR",
  NG: "NGN",
  KE: "KES",
  EG: "EGP",
  AR: "ARS",
  CL: "CLP",
  CO: "COP",
  TH: "THB",
  MY: "MYR",
  ID: "IDR",
  PH: "PHP",
  VN: "VND",
  UA: "UAH",
  IS: "ISK",
};

/** The region of a locale tag; a bare language ("fr") gets its likeliest one. */
function regionOf(locale: string): string | null {
  try {
    const parsed = new Intl.Locale(locale);
    return parsed.region ?? parsed.maximize().region ?? null;
  } catch {
    return null;
  }
}

/** A currency code for a locale such as `fr-FR`, or `fallback` when it can't be told. */
export function currencyFromLocale(locale: string | undefined, fallback: string): string {
  const region = locale ? regionOf(locale) : null;
  return (region && BY_REGION[region]) || fallback;
}

/** The browser's zone, or "" when it reports none (the field then starts empty). */
export function zoneFromBrowser(zone: string | undefined): string {
  return zone && zone.trim() ? zone.trim() : "";
}
