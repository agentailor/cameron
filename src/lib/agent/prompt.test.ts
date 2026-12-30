import { describe, expect, it } from "vitest";
import { buildSystemPrompt, SYSTEM_PROMPT } from "./prompt";

/**
 * The skills section is the always-on half of progressive disclosure, so what it says — and what
 * it says when there is nothing to say — is a contract with the model.
 */

describe("buildSystemPrompt", () => {
  /** An empty "Available skills:" heading would advertise a capability that isn't there. */
  it("returns the prompt untouched when there are no skills", () => {
    expect(buildSystemPrompt([])).toBe(SYSTEM_PROMPT);
  });

  it("lists every skill's name and description", () => {
    const prompt = buildSystemPrompt([
      { name: "expense-reporter", description: "Turn spending questions into visual reports." },
      { name: "tax-helper", description: "Prepare figures for a tax return." },
    ]);

    expect(prompt).toContain("expense-reporter");
    expect(prompt).toContain("Turn spending questions into visual reports.");
    expect(prompt).toContain("tax-helper");
    expect(prompt).toContain("Prepare figures for a tax return.");
  });

  it("carries no date, so it never changes from day to day, and says where the date is", () => {
    expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(SYSTEM_PROMPT).toContain("start with a `[Current date: …]` line");
  });

  /** Without it, an approved write that had run was reported as still waiting. */
  it("says a successful result means the write is done", () => {
    expect(SYSTEM_PROMPT.replace(/\s+/g, " ")).toContain(
      "report it as done, never as pending or waiting for approval",
    );
  });

  it("keeps the base prompt and tells the agent how to load a skill", () => {
    const prompt = buildSystemPrompt([{ name: "demo", description: "A demo." }]);

    expect(prompt.startsWith(SYSTEM_PROMPT)).toBe(true);
    expect(prompt).toContain("load_skill");
  });

  it("ends with how to ask the owner, by where the agent runs", () => {
    const skills = [{ name: "demo", description: "A demo." }];
    const base = buildSystemPrompt(skills);
    const chat = buildSystemPrompt(skills, "chat");
    const task = buildSystemPrompt(skills, "task");

    expect(chat.startsWith(base)).toBe(true);
    expect(chat.slice(base.length)).toContain("You're chatting with your owner");
    expect(chat.slice(base.length)).toContain("Offers to do more go in your reply");

    expect(task.startsWith(base)).toBe(true);
    const taskSection = task.slice(base.length);
    expect(taskSection).toContain("The owner isn't here");
    expect(taskSection).toContain("ask with `ask_owner`");
    expect(taskSection).toContain("never answered");
    expect(taskSection).toContain("sign in on Connections");

    expect(buildSystemPrompt([], "chat")).toContain("You're chatting with your owner");
  });

  /** Without the tool (email runs), naming it would invite a call to nothing. */
  it("never mentions ask_owner to an agent that doesn't have it", () => {
    expect(buildSystemPrompt([])).not.toContain("ask_owner");
  });
});
