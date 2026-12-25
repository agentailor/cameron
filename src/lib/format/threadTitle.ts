/** Fallback when a first message has neither text nor a file to name the thread after. */
export const DEFAULT_THREAD_TITLE = "New thread";

const MAX_LENGTH = 48;

/** Longest file name in a title, so "and 2 more" after it stays visible. */
const MAX_FILE_NAME = 32;

/** What `withPastedName` calls a clipboard image; the name says nothing the owner chose. */
const PASTED_IMAGE = /^pasted-image-\d{4}-\d{2}-\d{2}-\d{6}(-\d+)?\.[a-z0-9]+$/i;

/**
 * Title for a new thread, derived from its first message, or from its files when it has no text.
 *
 * Trimmed at a word boundary so the label reads as words rather than a cut-off token, and capped
 * well under the sidebar's width — the list truncates with an ellipsis anyway, so a longer title
 * only costs payload.
 */
export function deriveThreadTitle(message: string, fileNames: readonly string[] = []): string {
  // Collapse newlines and runs of whitespace: a pasted multi-line prompt should not become a
  // title with line breaks in it.
  const normalized = message.replace(/\s+/g, " ").trim();
  if (!normalized) return titleFromFiles(fileNames);

  if (normalized.length <= MAX_LENGTH) return normalized;

  const clipped = normalized.slice(0, MAX_LENGTH);
  const lastSpace = clipped.lastIndexOf(" ");
  // Only honor the word boundary if it keeps a reasonable amount of the text; a very early space
  // ("Supercalifragilistic x") would otherwise leave a one-word title.
  const base = lastSpace > MAX_LENGTH * 0.6 ? clipped.slice(0, lastSpace) : clipped;
  return `${base.replace(/[\s.,;:!?-]+$/, "")}…`;
}

/** "Uploaded march.pdf and 2 more"; a file with a real name comes before pasted images. */
function titleFromFiles(fileNames: readonly string[]): string {
  if (fileNames.length === 0) return DEFAULT_THREAD_TITLE;
  const named = fileNames.find((name) => name.trim() !== "" && !PASTED_IMAGE.test(name));
  if (named === undefined) {
    return fileNames.length === 1 ? "Pasted image" : `${fileNames.length} pasted images`;
  }
  const name = named.replace(/\s+/g, " ").trim();
  const shown = name.length > MAX_FILE_NAME ? `${name.slice(0, MAX_FILE_NAME - 1)}…` : name;
  const others = fileNames.length - 1;
  return `Uploaded ${shown}${others > 0 ? ` and ${others} more` : ""}`;
}
