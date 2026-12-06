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
  /** Whether the owner chose a time zone (else the server's zone is in use). */
  timezoneSet: boolean;
  /** The owner's own currency, or null while unset (so a form never overwrites it with a guess). */
  currency: string | null;
}

export interface SettingsFraming {
  /** The "Step 2 of 2" bar: only for an install with nothing in it yet. */
  progress: boolean;
  title: string;
  intro: string;
}

/** An install with data is confirming two settings, not setting up: no progress, no step count. */
export function settingsFraming(state: {
  hasData: boolean;
  timezoneSet: boolean;
}): SettingsFraming {
  if (!state.hasData) {
    return {
      progress: true,
      title: "Currency and time zone",
      intro:
        "Cameron uses them for amounts that don't name a currency, today's date and when your tasks run. You can change both later in Settings.",
    };
  }
  return {
    progress: false,
    title: "Confirm your currency and time zone",
    intro:
      "Cameron needs them for amounts and dates." +
      (state.timezoneSet ? "" : " Until now it has used the server's time zone."),
  };
}
