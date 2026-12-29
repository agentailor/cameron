/** Which model did something. Type only, so client components can use it. */

/** A model as the owner configured it. */
export interface ModelRef {
  provider: string;
  model: string;
}

/** Saved on a reply (lib/agent/modelMark.ts). */
export interface ModelMark extends ModelRef {
  /** The name the provider reported, when it reports one: an alias can move to a new snapshot. */
  reported?: string;
}
