import type { ReleaseChange } from "./release";

/**
 * Whether a call that waited for approval across an upgrade still means what the owner saw. A tool
 * drops an argument it no longer knows and runs anyway, so the owner would have approved one thing
 * and got another. See docs/DEPLOYING.md, "Runs paused across an upgrade".
 */

/** What is read of a tool: the schema its arguments are parsed with. */
export interface CheckedTool {
  name: string;
  schema?: unknown;
}

interface SafeParser {
  safeParse(value: unknown): {
    success: boolean;
    data?: unknown;
    error?: { issues: { path: PropertyKey[]; message: string }[] };
  };
}

const canParse = (schema: unknown): schema is SafeParser =>
  typeof (schema as SafeParser | null)?.safeParse === "function";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Paths of `given` that parsing dropped, e.g. `tip` or `rows.0.note`. */
function droppedPaths(given: unknown, parsed: unknown, path: string[] = []): string[] {
  // A value the schema turned into something else has no keys to compare.
  if (!isObject(given) || !isObject(parsed)) return [];
  return Object.keys(given).flatMap((key) => {
    const at = [...path, key];
    return key in parsed ? droppedPaths(given[key], parsed[key], at) : [at.join(".")];
  });
}

/**
 * Why the arguments no longer fit the tool, or null when they do. Null too when it can't be told:
 * a connected server's tool isn't Cameron's to version, and a removed tool runs nothing anyway.
 */
export function misfitOf(args: unknown, tool: CheckedTool | undefined): string | null {
  if (!tool || !canParse(tool.schema)) return null;
  const parsed = tool.schema.safeParse(args);
  if (!parsed.success) {
    const issues = parsed.error?.issues ?? [];
    return issues.map((i) => `${i.path.join(".") || "arguments"}: ${i.message}`).join("; ");
  }
  const dropped = droppedPaths(args, parsed.data);
  return dropped.length > 0 ? `no longer used: ${dropped.join(", ")}` : null;
}

/** The paused calls that no longer fit, by call id. Empty when the release hasn't changed. */
export function misfitsAcross(
  change: ReleaseChange | null,
  calls: readonly { id: string; name: string; args: unknown }[],
  tools: readonly CheckedTool[],
): Map<string, string> {
  const misfits = new Map<string, string>();
  if (!change) return misfits;
  const byName = new Map(tools.map((t) => [t.name, t]));
  for (const call of calls) {
    const why = misfitOf(call.args, byName.get(call.name));
    if (why === null) continue;
    misfits.set(
      call.id,
      `Cameron was updated from v${change.askedOn} to v${change.current} while this waited, and ` +
        `these arguments no longer fit ${call.name} (${why})`,
    );
  }
  return misfits;
}
