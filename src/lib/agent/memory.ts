import { BaseMessage } from "@langchain/core/messages";
import { pausedResultsOf, type PausedResult } from "./pausedResults";
import { releaseOf, stampReleases } from "./release";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { Pool } from "pg";
import { TimedConnectClient } from "@/lib/database/connectTimeout";
import * as dotenv from "dotenv";

if (process.env.NODE_ENV !== "test") {
  dotenv.config();
}

/**
 * Creates a PostgresSaver instance using environment variables
 * @returns PostgresSaver instance
 */
export function createPostgresMemory(): PostgresSaver {
  const connectionString = `${process.env.DATABASE_URL}${
    process.env.DB_SSLMODE ? `?sslmode=${process.env.DB_SSLMODE}` : ""
  }`;
  // Every checkpoint any run writes says which release wrote it (see release.ts).
  // Its own pool, with the same connect limit as the app's (src/lib/database/db.ts).
  const pool = new Pool({ connectionString, Client: TimedConnectClient });
  return stampReleases(new PostgresSaver(pool));
}

/**
 * Retrieves the message history for a specific thread.
 * @param threadId - The ID of the thread to retrieve history for.
 * @returns An array of messages associated with the thread.
 */
export const getHistory = async (threadId: string): Promise<BaseMessage[]> => {
  await setupCheckpointer();
  const history = await postgresCheckpointer.get({
    configurable: { thread_id: threadId },
  });
  return Array.isArray(history?.channel_values?.messages) ? history.channel_values.messages : [];
};

/**
 * The interrupts a thread is paused on, read from the latest checkpoint's pending writes. Lets a
 * reloaded thread show its approval card without building the agent.
 */
export const getPendingInterrupts = async (threadId: string): Promise<{ value: unknown }[]> => {
  await setupCheckpointer();
  const tuple = await postgresCheckpointer.getTuple({ configurable: { thread_id: threadId } });
  return (tuple?.pendingWrites ?? [])
    .filter(([, channel]) => channel === "__interrupt__")
    .flatMap(([, , value]) => (Array.isArray(value) ? value : [value])) as { value: unknown }[];
};

/** Results of the calls that finished in the step a thread is paused in (see pausedResults.ts). */
export const getPausedResults = async (threadId: string): Promise<PausedResult[]> => {
  await setupCheckpointer();
  const tuple = await postgresCheckpointer.getTuple({ configurable: { thread_id: threadId } });
  return pausedResultsOf(tuple?.pendingWrites ?? []);
};

/** The release a thread's latest checkpoint was written on; null when none was recorded. */
export const getCheckpointRelease = async (threadId: string): Promise<string | null> => {
  await setupCheckpointer();
  const tuple = await postgresCheckpointer.getTuple({ configurable: { thread_id: threadId } });
  return releaseOf(tuple?.metadata);
};

/**
 * A thread's latest checkpoint (every message so far) and its pending writes as JSON text, for the
 * file reference check; "" when it has none. Messages only accumulate, so the latest checkpoint
 * holds every attachment and tool call the thread ever had.
 */
export const threadStateText = async (threadId: string): Promise<string> => {
  await setupCheckpointer();
  const tuple = await postgresCheckpointer.getTuple({ configurable: { thread_id: threadId } });
  if (!tuple) return "";
  return JSON.stringify([tuple.checkpoint.channel_values, tuple.pendingWrites ?? []]);
};

/**
 * Deletes a thread's conversation history (`checkpoints`, `checkpoint_blobs`, `checkpoint_writes`).
 *
 * These tables are owned by the checkpointer, not Drizzle, so deleting a thread must clear them
 * alongside the `thread` row or the messages are orphaned. A no-op when the thread has no history.
 */
export const deleteThreadCheckpoints = async (threadId: string): Promise<void> => {
  await setupCheckpointer();
  await postgresCheckpointer.deleteThread(threadId);
};

export const postgresCheckpointer = createPostgresMemory();

let setupPromise: Promise<void> | null = null;

/**
 * One-time initialization for the Postgres checkpointer — ensures its tables/extensions exist.
 * Idempotent and shared by every entry point that touches checkpoint data (agent creation and
 * thread deletion), so deleting a thread can never hit a missing table on a fresh database.
 */
export async function setupCheckpointer(): Promise<void> {
  if (!setupPromise) {
    setupPromise = postgresCheckpointer.setup().catch((err) => {
      // Reset so a future call can retry if initial setup failed.
      setupPromise = null;
      console.error("Failed to setup postgres checkpointer:", err);
      throw err;
    });
  }
  await setupPromise;
}
