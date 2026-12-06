import { describe, expect, it } from "vitest";
import { currencyFromLocale, zoneFromBrowser } from "./browserDefaults";
import { hasData, nextStep } from "./steps";

const all = { modelConfigured: true, currencySet: true, timezoneSet: true };

describe("nextStep", () => {
  it("starts with the model", () => {
    expect(nextStep({ modelConfigured: false, currencySet: false, timezoneSet: false })).toBe(
      "model",
    );
  });

  it("asks for the model first even when the settings are already set", () => {
    expect(nextStep({ ...all, modelConfigured: false })).toBe("model");
  });

  it("then the settings, while either is unset", () => {
    expect(nextStep({ ...all, currencySet: false })).toBe("settings");
    expect(nextStep({ ...all, timezoneSet: false })).toBe("settings");
  });

  it("is done once the model and both settings are set", () => {
    expect(nextStep(all)).toBe("done");
  });
});

describe("hasData", () => {
  it("is false with no transaction and no chat", () => {
    expect(hasData({ transactions: 0, chats: 0 })).toBe(false);
  });
  it("is true with either", () => {
    expect(hasData({ transactions: 1, chats: 0 })).toBe(true);
    expect(hasData({ transactions: 0, chats: 2 })).toBe(true);
  });
});

describe("currencyFromLocale", () => {
  it("reads the region", () => {
    expect(currencyFromLocale("fr-FR", "USD")).toBe("EUR");
    expect(currencyFromLocale("en-GB", "USD")).toBe("GBP");
    expect(currencyFromLocale("pt-BR", "USD")).toBe("BRL");
  });
  it("guesses the likeliest region for a bare language", () => {
    expect(currencyFromLocale("ja", "USD")).toBe("JPY");
  });
  it("falls back for an unlisted region, a bad tag or none", () => {
    expect(currencyFromLocale("en-NP", "USD")).toBe("USD");
    expect(currencyFromLocale("not a locale", "USD")).toBe("USD");
    expect(currencyFromLocale(undefined, "EUR")).toBe("EUR");
  });
});

describe("zoneFromBrowser", () => {
  it("passes a zone through and blanks a missing one", () => {
    expect(zoneFromBrowser(" Europe/Paris ")).toBe("Europe/Paris");
    expect(zoneFromBrowser(undefined)).toBe("");
    expect(zoneFromBrowser("  ")).toBe("");
  });
});
