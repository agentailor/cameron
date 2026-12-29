import type { ModelMark, ModelRef } from "@/types/model";

/**
 * Which model wrote which reply. A reply is marked only when its model differs from the last mark
 * in its conversation, so a reply's model is the nearest mark at or above it. Replies before the
 * first mark are unknown. See docs/ARCHITECTURE.md, "Which model wrote what". Type imports only:
 * the chat reads marks too.
 */
export const MODEL_MARK_KEY = "cameronModel";

type MessageLike = { additional_kwargs?: unknown; tool_calls?: unknown };

const text = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : undefined);

export function modelMarkOf(kwargs: unknown): ModelMark | null {
  const mark = (kwargs as Record<string, unknown> | null | undefined)?.[MODEL_MARK_KEY] as
    Record<string, unknown> | null | undefined;
  const provider = text(mark?.provider);
  const model = text(mark?.model);
  if (!provider || !model) return null;
  const reported = text(mark?.reported);
  return { provider, model, ...(reported ? { reported } : {}) };
}

export const sameModel = (a: ModelRef, b: ModelRef) =>
  a.provider === b.provider && a.model === b.model;

/** Names for models shown together: the model alone, with its provider where two share a name. */
export function modelNames(models: readonly ModelRef[]): string[] {
  return models.map((m) =>
    models.some((o) => o.model === m.model && o.provider !== m.provider)
      ? `${m.provider}: ${m.model}`
      : m.model,
  );
}

/** Whether `next` says something `last` didn't. A missing reported name says nothing. */
export function isNewMark(last: ModelMark | null, next: ModelMark): boolean {
  if (!last || !sameModel(last, next)) return true;
  return next.reported !== undefined && next.reported !== last.reported;
}

/** The mark in force at the end of these messages. */
export function lastModelMark(messages: readonly MessageLike[]): ModelMark | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const mark = modelMarkOf(messages[i].additional_kwargs);
    if (mark) return mark;
  }
  return null;
}

/**
 * The model that asked for a tool call. Not the one running now: the owner can switch models
 * before approving it.
 */
export function modelOfCall(
  messages: readonly MessageLike[] | undefined,
  callId: string | undefined,
): ModelMark | null {
  if (!messages || !callId) return null;
  const at = messages.findLastIndex(
    (m) =>
      Array.isArray(m.tool_calls) &&
      m.tool_calls.some((c) => (c as { id?: unknown } | null)?.id === callId),
  );
  return at === -1 ? null : lastModelMark(messages.slice(0, at + 1));
}

/** The provider's own name for the model, from a reply's metadata. Not every adapter keeps it. */
export function reportedModelOf(metadata: unknown): string | undefined {
  const meta = metadata as Record<string, unknown> | null | undefined;
  return text(meta?.model_name) ?? text(meta?.model);
}
