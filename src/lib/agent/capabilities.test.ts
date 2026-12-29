import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { listCapabilities, GATED_TOOL_NAMES } from "./capabilities";
import {
  ANNOUNCED_TOOL_NAMES,
  LOAD_TOOLS_TOOL_NAME,
  UNGATED_TOOL_NAMES,
  isConnectedTool,
} from "./gatedTools";

/**
 * The /capabilities page is only honest if it matches the tools actually registered. Most groups
 * are derived from the real arrays, so they can't drift. The CSV entries are transcribed by hand
 * (see the note in capabilities.ts) — this test pins them to the real tools so a renamed or added
 * CSV tool fails here instead of silently misinforming the user.
 */

// csvImport imports the S3 client, which throws at module load without credentials.
vi.mock("@/lib/storage/content", () => ({ extractTextContent: vi.fn() }));

const { csvImportTools } = await import("./tools/csvImport");

// documents reaches the S3 client the same way.
vi.mock("@/lib/storage/upload", () => ({ getFileWithType: vi.fn() }));
const { createDocumentTools } = await import("./tools/documents");

describe("listCapabilities", () => {
  it("exposes every built-in tool with a usable description", () => {
    const caps = listCapabilities();
    expect(caps.length).toBeGreaterThan(0);
    for (const c of caps) {
      expect(c.name, "name").toBeTruthy();
      expect(c.description.length, `description for ${c.name}`).toBeGreaterThan(20);
      expect(c.group, `group for ${c.name}`).toBeTruthy();
    }
  });

  it("flags exactly the announced tools, none of them gated", () => {
    const caps = listCapabilities();
    expect(
      caps
        .filter((c) => c.announced)
        .map((c) => c.name)
        .sort(),
    ).toEqual([...ANNOUNCED_TOOL_NAMES].sort());
    expect(caps.filter((c) => c.announced && c.gated)).toEqual([]);
  });

  it("flags exactly the gated tools as needing approval", () => {
    const gated = listCapabilities()
      .filter((c) => c.gated)
      .map((c) => c.name)
      .sort();
    expect(gated).toEqual([...GATED_TOOL_NAMES].sort());
  });

  it("takes every built-in write for Cameron's own, and any other recorded tool for a server's", () => {
    for (const name of [...GATED_TOOL_NAMES, ...ANNOUNCED_TOOL_NAMES]) {
      expect(isConnectedTool(name), name).toBe(false);
    }
    expect(isConnectedTool("mail_search")).toBe(true);
  });

  it("classes every built-in tool as gated or ungated, never both (any other name is gated)", () => {
    const builtin = listCapabilities()
      .map((c) => c.name)
      .sort();
    const ungated = new Set<string>(UNGATED_TOOL_NAMES);
    expect(GATED_TOOL_NAMES.filter((n) => ungated.has(n))).toEqual([]);
    // A built-in read missing here would pause for approval; an extra name would let one through.
    expect([...GATED_TOOL_NAMES, ...UNGATED_TOOL_NAMES].sort()).toEqual(
      [...builtin, LOAD_TOOLS_TOOL_NAME].sort(),
    );
  });

  it("lists the same CSV tools the agent registers", () => {
    const listed = listCapabilities()
      .filter((c) => c.group === "CSV import")
      .map((c) => c.name)
      .sort();
    expect(listed).toEqual(csvImportTools.map((t) => t.name).sort());
  });

  it("lists the same document tools the agent registers", () => {
    const listed = listCapabilities()
      .filter((c) => c.group === "Documents")
      .map((c) => c.name)
      .sort();
    const real = createDocumentTools({
      model: {} as never,
      reader: { provider: "test", model: "model" },
    });
    expect(listed).toEqual(real.map((t) => t.name).sort());
  });

  it("lists the same task tools the agent registers", async () => {
    const { ownTaskTools } = await import("./tools/ownTaskTools");
    const listed = listCapabilities()
      .filter((c) => c.group === "Your tasks")
      .map((c) => c.name)
      .sort();
    expect(listed).toEqual(ownTaskTools.map((t) => t.name).sort());
  });

  it("lists the same skill tools the agent registers", async () => {
    const { skillTools } = await import("./tools/skills");
    const listed = listCapabilities()
      .filter((c) => c.group === "Skills")
      .map((c) => c.name)
      .sort();
    expect(listed).toEqual(skillTools.map((t) => t.name).sort());
  });

  /**
   * A tool array that isn't spread into `builtin` is never bound to the agent, and nothing else
   * catches it: the arrays are all `StructuredToolInterface[]`, so a mix-up typechecks, and this
   * page still lists the tools either way. `index.ts` can't be imported here (it pulls in `pg`),
   * so this reads the source instead.
   */
  it("registers every capability group in the agent's builtin tools", async () => {
    const src = await readFile(new URL("./index.ts", import.meta.url), "utf8");
    const builtin = src.slice(
      src.indexOf("const builtin = ["),
      src.indexOf("];", src.indexOf("const builtin = [")),
    );

    const groups = [
      "financeTools",
      "transactionEditTools",
      "csvImportTools",
      "analyticsTools",
      "categoryTools",
      "skillTools",
      "chartTools",
    ];
    for (const g of groups) {
      expect(builtin, `${g} is not spread into builtin`).toContain(`...${g}`);
    }
    expect(builtin, "the task tools are not offered in chat").toMatch(
      /\.\.\.\(cfg\?\.ownerTasks\s*\?\s*createOwnTaskTools\(/,
    );
    // Task runs only, so it is conditional.
    expect(builtin, "ask_owner is not offered to task runs").toContain(
      "...(cfg?.askOwner ? ownerQuestionTools : [])",
    );
    // Built per agent from the reading model (buildDocumentTools), so it is a local, not an array.
    expect(builtin, "document tools are not spread into builtin").toContain("...documentTools");
    // ./tools/config is imported under an ALIAS because of the collision above, and it is the
    // alias that must feed `builtin` — spreading the shadowed local name is the bug this pins.
    const aliasImport = new RegExp(String.raw`configTools as (\w+) \} from "\./tools/config"`).exec(
      src,
    );
    expect(aliasImport, "./tools/config must be imported under an alias").not.toBeNull();
    expect(builtin, "config tools are not spread into builtin").toContain(`...${aliasImport![1]}`);
  });

  it("names only tools that exist", () => {
    const names = new Set(listCapabilities().map((c) => c.name));
    for (const gated of GATED_TOOL_NAMES) {
      expect(names, `${gated} is gated but not listed`).toContain(gated);
    }
  });
});
