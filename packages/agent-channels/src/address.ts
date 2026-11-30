const ADDRESS = /^[^\s@<>()[\],;:"\\]+@[^\s@<>()[\],;:"\\]+\.[^\s@<>()[\],;:"\\.]+$/;

/**
 * The single address in a From-style value (`ada@x.io`, `Ada <ada@x.io>`, `"Lovelace, Ada"
 * <ada@x.io>`), lowercased. `null` for none, several, or anything malformed.
 */
export function parseAddress(value: string): string | null {
  const unquoted = value.replace(/"(?:[^"\\]|\\.)*"/g, "").trim();
  if (unquoted.includes('"')) return null;

  let candidate: string;
  const opens = unquoted.split("<").length - 1;
  if (opens === 0) {
    candidate = unquoted;
  } else if (opens === 1) {
    const match = /^[^<>]*<([^<>]*)>\s*$/.exec(unquoted);
    if (!match) return null;
    if (/[,;]/.test(unquoted.slice(0, unquoted.indexOf("<")))) return null;
    candidate = match[1];
  } else {
    return null;
  }

  const address = candidate.trim().toLowerCase();
  return ADDRESS.test(address) ? address : null;
}

/** A configured owner address, or `null` if it isn't one plain address. */
export function normalizeOwner(value: string | null | undefined): string | null {
  if (!value) return null;
  const address = parseAddress(value);
  return address && address === value.trim().toLowerCase() ? address : null;
}

/**
 * The owner's configured addresses, normalized, first one first (the one the channel writes to).
 * `null` if there are none, or if any one isn't a plain address: a list with a bad entry is a
 * misconfiguration, never silently shortened.
 */
export function normalizeOwners(
  value: string | readonly string[] | null | undefined,
): string[] | null {
  if (!value) return null;
  const list = typeof value === "string" ? [value] : value;
  const owners: string[] = [];
  for (const entry of list) {
    const address = normalizeOwner(entry);
    if (!address) return null;
    if (!owners.includes(address)) owners.push(address);
  }
  return owners.length > 0 ? owners : null;
}
