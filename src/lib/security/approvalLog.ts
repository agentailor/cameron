/**
 * Every approval the owner resolves goes to the security log: one `approval_decision` per call,
 * with the tool's name and the decision only. docs/SECURITY_LOG.md.
 */
import { clientIp, userAgent } from "@/lib/auth/clientInfo";
import { trustsProxy } from "@/lib/auth/config";
import * as securityLog from "@/lib/repositories/securityEventRepository";
import type { ApprovalDecision } from "@/types/message";
import type { SecurityEventInput } from "./events";

/** Who decided: the owner's session and the request's address and user agent. */
export interface ApprovalActor {
  sessionId: string | null;
  ip: string | null;
  userAgent: string | null;
}

export interface DecidedCall {
  name: string;
  decision: ApprovalDecision;
  /** A denial that came with the owner's reason. The text itself is never logged. */
  withReason?: boolean;
}

export function actorOf(headers: Headers, owner: { sessionId: string | null }): ApprovalActor {
  return {
    sessionId: owner.sessionId,
    ip: clientIp(headers, trustsProxy(process.env)),
    userAgent: userAgent(headers),
  };
}

/** The events for one resolved batch. Pure. */
export function approvalEvents(
  calls: DecidedCall[],
  where: { threadId?: string; runId?: string },
  actor: ApprovalActor,
  alwaysAllow: readonly string[] = [],
): SecurityEventInput[] {
  return calls.map((call) => ({
    kind: "approval_decision",
    detail: {
      tool: call.name,
      decision: call.decision,
      ...(call.decision === "allow" && alwaysAllow.includes(call.name) && { alwaysAllow: true }),
      ...(call.decision === "deny" && call.withReason && { withReason: true }),
      ...(where.threadId && { threadId: where.threadId }),
      ...(where.runId && { runId: where.runId }),
    },
    ...actor,
  }));
}

/** Records each event; a failure is reported, not thrown, so the owner's decision still runs. */
export async function logApprovalDecisions(
  ...args: Parameters<typeof approvalEvents>
): Promise<void> {
  for (const event of approvalEvents(...args)) {
    try {
      await securityLog.record(event);
    } catch (error) {
      console.error("[security] Could not record an approval decision:", error);
    }
  }
}
