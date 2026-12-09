import { describe, expect, it } from "vitest";
import { PROVIDERS } from "./modelSettings";
import { SPEND_LIMIT_LINKS, spendLimitLinkFor } from "./spendLimits";

describe("spend limit links", () => {
  it("covers every supported provider with an https link", () => {
    for (const p of PROVIDERS) {
      const link = spendLimitLinkFor(p.id);
      expect(link, p.id).not.toBeNull();
      expect(new URL(link!.href).protocol).toBe("https:");
    }
  });

  it("has no link for a provider Cameron doesn't know", () => {
    expect(spendLimitLinkFor("nope")).toBeNull();
    expect(Object.keys(SPEND_LIMIT_LINKS)).toHaveLength(PROVIDERS.length);
  });
});
