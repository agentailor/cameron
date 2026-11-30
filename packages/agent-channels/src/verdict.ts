import { parseAddress } from "./address";
import type { SenderAuth, SenderVerdict } from "./types";

export interface VerdictInput {
  /** The raw From value. */
  from: string;
  /** The owner's normalized address. */
  owner: string;
  auth: SenderAuth | null;
  /** The adapter's `authenticatesSender` capability. */
  authenticatesSender: boolean;
}

/**
 * Who sent a message. `owner` needs the owner's address and a DMARC pass, the one check that ties
 * the authenticated domain to From. DKIM and SPF alone never count.
 */
export function senderVerdict(input: VerdictInput): SenderVerdict {
  if (parseAddress(input.from) !== input.owner) return "stranger";
  const auth = input.authenticatesSender ? input.auth : null;
  return auth?.dmarc === "pass" ? "owner" : "unverified";
}
