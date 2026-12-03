import { describe, expect, it } from "vitest";
import { deletionNote } from "./ownTaskNotes";

describe("deletionNote", () => {
  it("names what goes, in words that fit the number of runs", () => {
    expect(deletionNote(0)).toMatch(/no runs yet/);
    expect(deletionNote(1)).toMatch(/its run, the run's conversation/);
    expect(deletionNote(12)).toMatch(/its 12 runs, their conversations/);
  });

  it("says the ledger keeps what the runs logged", () => {
    expect(deletionNote(1)).toMatch(/stay in your ledger/);
    expect(deletionNote(3)).toMatch(/stay in your ledger/);
  });
});
