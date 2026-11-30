import { parseAddress } from "./address";
import type { SenderAuth, SenderVerdict } from "./types";

export interface VerdictInput {
  /** The raw From value. */
  from: string;
  /** The owner's normalized addresses: any of them is the owner. */
  owners: readonly string[];
  auth: SenderAuth | null;
  /** The adapter's `authenticatesSender` capability. */
  authenticatesSender: boolean;
}

/**
 * Who sent a message. `owner` needs one of the owner's addresses and a DMARC pass, the one check
 * that ties the authenticated domain to From. DKIM and SPF alone never count. Each address passes
 * or fails on its own: listing several adds no trust between them.
 */
export function senderVerdict(input: VerdictInput): SenderVerdict {
  const from = parseAddress(input.from);
  if (!from || !input.owners.includes(from)) return "stranger";
  const auth = input.authenticatesSender ? input.auth : null;
  return auth?.dmarc === "pass" ? "owner" : "unverified";
}
