import { describe, expect, it } from "vitest";
import {
  LEGACY_REDIRECTS,
  SETTINGS_SECTIONS,
  advancedOpenFor,
  isSettingsPath,
  sectionHref,
  sectionOfPath,
} from "./sections";

describe("settings sections", () => {
  it("gives every section its own URL under /settings", () => {
    const hrefs = SETTINGS_SECTIONS.map((s) => sectionHref(s.id));
    expect(new Set(hrefs).size).toBe(SETTINGS_SECTIONS.length);
    for (const s of SETTINGS_SECTIONS) {
      expect(sectionOfPath(sectionHref(s.id))?.id).toBe(s.id);
    }
  });

  it("lists General through Security first, then the Advanced group", () => {
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual([
      "general",
      "model",
      "connections",
      "email",
      "memory",
      "security",
      "capabilities",
      "limits",
      "redaction",
    ]);
    expect(SETTINGS_SECTIONS.filter((s) => s.group === "advanced").map((s) => s.id)).toEqual([
      "capabilities",
      "limits",
      "redaction",
    ]);
  });

  it("opens Advanced only for its members", () => {
    expect(advancedOpenFor("/settings/limits")).toBe(true);
    expect(advancedOpenFor("/settings/capabilities")).toBe(true);
    expect(advancedOpenFor("/settings/redaction")).toBe(true);
    expect(advancedOpenFor("/settings/model")).toBe(false);
    expect(advancedOpenFor("/tasks")).toBe(false);
  });

  it("knows what is a settings path", () => {
    expect(isSettingsPath("/settings")).toBe(true);
    expect(isSettingsPath("/settings/email")).toBe(true);
    expect(isSettingsPath("/settingsfoo")).toBe(false);
    expect(sectionOfPath("/settings/nope")).toBeNull();
    expect(sectionOfPath("/email")).toBeNull();
  });
});

describe("legacy redirects", () => {
  it("sends every old page to a real section", () => {
    const map = Object.fromEntries(LEGACY_REDIRECTS.map((r) => [r.source, r.destination]));
    expect(map).toEqual({
      "/settings": "/settings/general",
      "/connections": "/settings/connections",
      "/email": "/settings/email",
      "/memory": "/settings/memory",
      "/capabilities": "/settings/capabilities",
    });
    for (const r of LEGACY_REDIRECTS) expect(sectionOfPath(r.destination)).not.toBeNull();
  });
});
