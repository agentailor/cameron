import { buildSystemPrompt } from "./prompt";
import { postgresCheckpointer, setupCheckpointer } from "./memory";
import type { DynamicTool, StructuredToolInterface } from "@langchain/core/tools";
import type { AgentConfigOptions } from "./util";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { createChatModel } from "./models";
import {
  ModelNotConfiguredError,
  readDocumentModel,
  readModelSettings,
  type ModelSettings,
} from "./modelSettings";
import { DocumentModelEnvError } from "@/lib/config/documentModel";
import { financeTools } from "./tools/finance";
import { transactionEditTools } from "./tools/transactionEdits";
import { csvImportTools } from "./tools/csvImport";
import { analyticsTools } from "./tools/analytics";
import { categoryTools } from "./tools/categories";
import { configTools as settingsTools } from "./tools/config";
import { chartTools } from "./tools/charts";
import { skillTools } from "./tools/skills";
import { createDocumentTools } from "./tools/documents";
import { createMemoryTools } from "./tools/memory";
import { ownerQuestionTools } from "./tools/ownerQuestions";
import { createOwnTaskTools } from "./tools/ownTaskTools";
import { draftServersOf } from "@/lib/tasks/draftTools";
import * as memoryRepo from "@/lib/repositories/memoryRepository";
import { listSkills } from "@/lib/skills/registry";
import { createAgent } from "langchain";
import { mcpServerDisclosureMiddleware } from "@agentailor/mcp-disclosure";
import { invalidToolCallMiddleware } from "./invalidToolCalls";
import { contextClearing } from "./contextEditing";
import { promptCaching } from "./promptCaching";
import { modelMarkMiddleware } from "./modelMarkMiddleware";
import { usageMiddleware } from "./usageMiddleware";
import { createUsageRecorder, type RecordUsage } from "@/lib/usage/record";
import { modelSwitchNoteMiddleware } from "./modelSwitchNote";
import { toolFailureMiddleware } from "./toolFailures";
import { alwaysAllowNoteMiddleware } from "./alwaysAllowNotes";
import { elicitationNoteMiddleware } from "./elicitationNotes";
import { loadDisclosureServers } from "@/lib/mcp/catalog";
import { createErrorClassifier, createToolResolver } from "@/lib/mcp/pool";
import { approvalGateMiddleware } from "./approvalGate";
import { snapshotOf, writeRecorderMiddleware } from "./writeRecorder";
import * as writeRecordRepo from "@/lib/repositories/writeRecordRepository";
import * as transactionRepo from "@/lib/repositories/transactionRepository";
import { AGENT_RECURSION_LIMIT } from "./recursion";

async function loadStoredMcp() {
  const { servers, records, catalogs } = await loadDisclosureServers();
  return {
    servers,
    resolveTool: createToolResolver(records, catalogs),
    classifyError: createErrorClassifier(records),
  };
}

/** `read_document` on the model picked for documents (docs/DOCUMENTS.md, "Which model reads"). */
async function buildDocumentTools(
  chat: ModelSettings,
  chatModel: BaseChatModel,
  recordUsage?: RecordUsage,
) {
  const chatReader = { provider: chat.provider, model: chat.model };
  try {
    const reader = await readDocumentModel(chat);
    if (reader.source === "chat")
      return createDocumentTools({ model: chatModel, reader: chatReader, recordUsage });
    return createDocumentTools({
      model: createChatModel({ ...reader, temperature: 1 }),
      reader: { provider: reader.provider, model: reader.model },
      recordUsage,
    });
  } catch (error) {
    if (!(error instanceof DocumentModelEnvError)) throw error;
    return createDocumentTools({
      model: chatModel,
      reader: chatReader,
      misconfigured: error.message,
    });
  }
}

/**
 * Create a new agent instance with the given configuration.
 * @param cfg Configuration options for the agent
 * @returns
 */
async function buildAgent(cfg?: AgentConfigOptions) {
  // An explicit pair (the eval harness) bypasses the stored settings entirely.
  let provider: string;
  let modelName: string;
  let baseUrl: string | null = null;
  let stored: ModelSettings | null = null;
  if (cfg?.provider && cfg?.model) {
    provider = cfg.provider;
    modelName = cfg.model;
    baseUrl = cfg.baseUrl ?? null;
  } else {
    stored = cfg?.modelSettings ?? (await readModelSettings());
    if (!stored) throw new ModelNotConfiguredError();
    provider = stored.provider;
    modelName = stored.model;
    baseUrl = stored.baseUrl;
  }
  const llm = createChatModel({ provider, model: modelName, temperature: 1, baseUrl });
  const recordUsage =
    cfg?.recordWrites && !cfg.bypassApprovalForEval
      ? createUsageRecorder(cfg.recordWrites)
      : undefined;
  // An explicit pair (the eval harness) reads with that same model.
  const documentTools = stored
    ? await buildDocumentTools(stored, llm, recordUsage)
    : createDocumentTools({ model: llm, reader: { provider, model: modelName } });
  const describeReader = cfg?.contextClearingForEval?.readDocument;
  if (describeReader) {
    for (const t of documentTools) {
      if (t.name === "read_document") t.description = describeReader(t.description);
    }
  }

  // Built-in finance tools are registered here (server-side) so they are always present and
  // cannot be omitted by the client. MCP tools are NOT registered: the disclosure middleware shows
  // them from the cached catalog and connects to a server only when one of its tools is called.
  // Approval is enforced by the gate below: built-in writes and every MCP tool.
  const mcp = cfg?.mcpForEval ?? (await loadStoredMcp());
  // Per-request tools supplied by the caller — not ./tools/config, which is `settingsTools`.
  const configTools = (cfg?.tools || []) as StructuredToolInterface[];

  const builtin = [
    ...financeTools,
    ...transactionEditTools,
    ...csvImportTools,
    ...analyticsTools,
    ...categoryTools,
    ...settingsTools,
    ...skillTools,
    ...chartTools,
    // Documents are read by the model picked for them, else the agent's own.
    ...documentTools,
    // recall's description lists the memories saved when this message started.
    ...createMemoryTools(await memoryRepo.list()),
    ...(cfg?.askOwner ? ownerQuestionTools : []),
    // The eval's mock servers aren't stored, so validate_task checks against them instead.
    ...(cfg?.ownerTasks
      ? createOwnTaskTools(cfg.mcpForEval ? { servers: () => draftServersOf(mcp.servers) } : {})
      : []),
  ];
  const allTools = [...builtin, ...configTools] as unknown as DynamicTool[];

  // Human-in-the-loop approval: built-in writes and every MCP tool pause for approve/reject
  // (`requiresApproval` in ./gatedTools); built-in reads, memory and load_tools run.
  //
  // The middleware is ALWAYS installed for anything reachable from a request — there is no
  // user-facing switch to turn the gate off. `bypassApprovalForEval` omits it for the eval
  // harness alone, which has no human to answer an interrupt (see AgentConfigOptions).
  const approval = cfg?.bypassApprovalForEval
    ? []
    : [approvalGateMiddleware({ preApproved: cfg?.preApprovedTools })];
  // Shows the model a list of capabilities and a tool once a search has loaded it, and runs a call
  // on a pooled connection. load_tools is not gated: it only changes visibility.
  const disclosure = mcpServerDisclosureMiddleware(mcp);
  // Inside disclosure, so the retry sees the full tool list, loaded MCP tools included.
  // Context clearing is off in the app (docs/MEMORY.md). On, it is innermost, so retries are trimmed.
  // Tool failures is outermost, so it catches a throw from any tool or middleware below it.
  // Elicitation notes mark a result whose server request the owner declined.
  // The switch note tells a model that earlier replies came from another one.
  // Always-allow notes tell the agent which tools the owner granted in the middle of its run.
  // Every write is recorded where it returns (chat, task and email runs, memory writes too);
  // outermost, so it sees the final result.
  const recorder =
    cfg?.recordWrites && !cfg.bypassApprovalForEval
      ? [
          writeRecorderMiddleware({
            origin: cfg.recordWrites.origin,
            runId: cfg.recordWrites.runId ?? null,
            threadId: cfg.recordWrites.threadId ?? null,
            preApproved: cfg.preApprovedTools ?? [],
            approvedCallIds: cfg.approvedCallIds,
            record: writeRecordRepo.record,
            recorded: writeRecordRepo.findCall,
            release: writeRecordRepo.releaseCall,
            versionsOf: async (ids) =>
              (await transactionRepo.getManyByIds(ids)).map((r) => ({
                id: r.id,
                version: r.version,
              })),
            memoriesOf: async (ids) => (await memoryRepo.getMany(ids)).map(snapshotOf),
          }),
        ]
      : [];
  const middleware = [
    ...recorder,
    modelMarkMiddleware({ provider, model: modelName }),
    toolFailureMiddleware(),
    elicitationNoteMiddleware(),
    alwaysAllowNoteMiddleware(),
    modelSwitchNoteMiddleware({ provider, model: modelName }),
    disclosure,
    invalidToolCallMiddleware(),
    ...contextClearing(cfg?.contextClearingForEval),
    // Inside disclosure, which adds to the system prompt whose end this marks. Not on `llm` itself:
    // `read_document` shares it, and a one-off read would pay for a cache nothing reads.
    ...promptCaching({ provider, model: modelName, temperature: 1, baseUrl }),
    ...(recordUsage ? [usageMiddleware({ provider, model: modelName }, recordUsage)] : []),
    ...approval,
  ];

  const agent = createAgent({
    model: llm,
    tools: allTools,
    systemPrompt: cfg?.systemPrompt || buildSystemPrompt(listSkills(), cfg?.askOwner),
    checkpointer: postgresCheckpointer,
    middleware,
  }).withConfig({ recursionLimit: AGENT_RECURSION_LIMIT });

  return agent;
}

// Public helper if explicit readiness is ever needed elsewhere.
export async function ensureAgent(cfg?: AgentConfigOptions) {
  // Ensure checkpointer is ready before returning an agent instance.
  await setupCheckpointer();
  return buildAgent(cfg);
}

// Named export to explicitly fetch a configured agent.
export async function getAgent(cfg?: AgentConfigOptions) {
  return ensureAgent(cfg);
}
