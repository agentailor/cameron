/**
 * The tools that return a client-only artifact alongside their model-facing content
 * (`responseFormat: "content_and_artifact"` — see `agent/tools/charts.ts`).
 *
 * This lives in its own module — with NO imports — for the same reason as `gatedTools.ts`:
 * the SSE layer needs to know which tools to wait on, and importing the tool module drags the
 * repositories and `pg` along with it.
 *
 * The set must be a POSITIVE signal. An absent artifact and a not-yet-arrived artifact are both
 * `undefined`, so without this list the stream cannot tell "this tool has none" from "keep
 * waiting" — and waiting on every tool stalls the stream until the whole run ends.
 */
export const ARTIFACT_TOOL_NAMES = ["render_chart"] as const;

/**
 * Tools whose result is sent from the graph's state, which carries the artifact, as soon as their
 * step completes. For an artifact worth showing but not worth holding a result until the run ends.
 */
export const RESULT_FROM_STATE_TOOL_NAMES = ["read_document"] as const;

export function resultFromState(name: string): boolean {
  return (RESULT_FROM_STATE_TOOL_NAMES as readonly string[]).includes(name);
}

export function producesArtifact(name: string): boolean {
  return (ARTIFACT_TOOL_NAMES as readonly string[]).includes(name);
}
