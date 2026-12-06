/** Pure: which first-run step a stack is on, and whether it has any data. See docs/UI.md. */

export type FirstRunStep = "model" | "settings" | "done";

export interface FirstRunFacts {
  modelConfigured: boolean;
  /** Chosen by the owner, not a fallback (`isSet`). */
  currencySet: boolean;
  timezoneSet: boolean;
}

/** The first missing step; a refresh resumes here because nothing else is stored. */
export function nextStep(facts: FirstRunFacts): FirstRunStep {
  if (!facts.modelConfigured) return "model";
  if (!facts.currencySet || !facts.timezoneSet) return "settings";
  return "done";
}

/** "No data yet" is no transaction and no chat. Task runs and memories don't count. */
export function hasData(counts: { transactions: number; chats: number }): boolean {
  return counts.transactions > 0 || counts.chats > 0;
}

/** `GET /api/first-run` */
export interface FirstRunState {
  step: FirstRunStep;
  hasData: boolean;
}
