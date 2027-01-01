import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import db from "@/lib/database/db";
import { modelUsage } from "@/lib/database/schema";
import { toColumnTimestamp } from "@/lib/database/timestamps";
import type { CallUsage, UsageOrigin, UsagePurpose } from "@/types/usage";

/** What each model call used (`model_usage`). The ONLY ORM seam for that table. */

export interface NewModelUsage extends CallUsage {
  origin: UsageOrigin;
  runId: string | null;
  threadId: string | null;
  messageId: string | null;
  purpose: UsagePurpose;
  provider: string;
  model: string;
}

export type ThreadCallUsage = CallUsage & { messageId: string | null };

const usageColumns = {
  input: modelUsage.inputTokens,
  cacheRead: modelUsage.cacheReadTokens,
  cacheWrite: modelUsage.cacheWriteTokens,
  output: modelUsage.outputTokens,
  cost: modelUsage.cost,
};

export async function record(call: NewModelUsage, at = new Date()): Promise<void> {
  await db.insert(modelUsage).values({
    id: randomUUID(),
    origin: call.origin,
    runId: call.runId,
    threadId: call.threadId,
    messageId: call.messageId,
    purpose: call.purpose,
    provider: call.provider,
    model: call.model,
    inputTokens: call.input,
    cacheReadTokens: call.cacheRead,
    cacheWriteTokens: call.cacheWrite,
    outputTokens: call.output,
    cost: call.cost,
    createdAt: toColumnTimestamp(at.toISOString())!,
  });
}

/** A conversation's calls, in the order they ran. */
export async function listForThread(threadId: string): Promise<ThreadCallUsage[]> {
  return db
    .select({ ...usageColumns, messageId: modelUsage.messageId })
    .from(modelUsage)
    .where(eq(modelUsage.threadId, threadId))
    .orderBy(asc(modelUsage.createdAt), asc(modelUsage.id));
}

export async function listForRun(runId: string): Promise<CallUsage[]> {
  return db
    .select(usageColumns)
    .from(modelUsage)
    .where(eq(modelUsage.runId, runId))
    .orderBy(asc(modelUsage.createdAt), asc(modelUsage.id));
}
