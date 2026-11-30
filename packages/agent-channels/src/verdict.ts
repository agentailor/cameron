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
 * Who sent a message. `owner` needs the owner's address plus a DMARC or aligned-DKIM pass, and no
 * DMARC fail. SPF alone never counts: it checks the envelope sender, not From.
 */
export function senderVerdict(input: VerdictInput): SenderVerdict {
  if (parseAddress(input.from) !== input.owner) return "stranger";
  const auth = input.authenticatesSender ? input.auth : null;
  if (!auth || auth.dmarc === "fail") return "unverified";
  return auth.dmarc === "pass" || auth.dkim === "pass" ? "owner" : "unverified";
}
