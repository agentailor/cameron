import { describe, expect, it } from "vitest";
import { apiDocsEnabled, isHosted, stdioAllowed } from "./hostedFeatures";

describe("hosted features", () => {
  it("are on in development and test", () => {
    for (const NODE_ENV of ["development", "test", undefined]) {
      expect(isHosted({ NODE_ENV })).toBe(false);
      expect(apiDocsEnabled({ NODE_ENV })).toBe(true);
      expect(stdioAllowed({ NODE_ENV })).toBe(true);
    }
  });

  it("are off in production unless set to true", () => {
    const prod = { NODE_ENV: "production" };
    expect(apiDocsEnabled(prod)).toBe(false);
    expect(stdioAllowed(prod)).toBe(false);
    expect(apiDocsEnabled({ ...prod, CAMERON_API_DOCS: "1" })).toBe(false);
    expect(stdioAllowed({ ...prod, CAMERON_ALLOW_STDIO: "yes" })).toBe(false);
    expect(apiDocsEnabled({ ...prod, CAMERON_API_DOCS: " TRUE " })).toBe(true);
    expect(stdioAllowed({ ...prod, CAMERON_ALLOW_STDIO: "true" })).toBe(true);
  });
});
