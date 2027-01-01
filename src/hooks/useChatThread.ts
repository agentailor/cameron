import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  MessageOptions,
  MessageResponse,
  AIMessageData,
  ApprovalDecision,
  RecordedDecision,
} from "@/types/message";
import { createMessageStream, fetchChatState } from "@/services/chatService";
import { checkSessionAfterStreamError } from "@/lib/auth/sessionExpiry";
import {
  pendingApprovalCalls,
  pendingApprovalIds,
  pendingElicitationsIn,
  pendingQuestionsIn,
} from "@/services/toolActivity";
import type { ElicitationResponses, PendingElicitation } from "@/lib/mcp/elicitation";
import type { OwnerAnswer, PendingQuestion } from "@/lib/questions/ownerQuestion";
import { runErrorMessage, type RunError } from "@/lib/agent/runErrors";
import { toWireDecision } from "@/lib/agent/denyReason";

interface UseChatThreadOptions {
  threadId: string | null;
}

/** How often a chat running elsewhere (another device, or before a reload) is read again. */
export const RUNNING_REFRESH_MS = 2000;

/** No run started: refused, failed while starting, or the connection dropped first. The box keeps it. */
export class MessageNotSentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MessageNotSentError";
  }
}

export interface UseChatThreadReturn {
  messages: MessageResponse[];
  isLoadingHistory: boolean;
  /** Cameron is working on this chat, but this screen didn't start it or lost its stream. */
  isRunningElsewhere: boolean;
  /** Why the last thing sent was refused. Cleared by the next one. */
  notice: string | null;
  isSending: boolean;
  historyError: Error | null;
  sendError: Error | null;
  sendMessage: (text: string, opts?: MessageOptions) => Promise<void>;
  refetchMessages: () => Promise<unknown>;
  /** Record one call's decision; the batch resumes once every pending call has one. */
  /** `reason`: a denial's optional note to the agent. */
  /** `always`: also let this tool run without asking in chat from the next message. */
  decideToolCall: (
    toolCallId: string,
    action: ApprovalDecision,
    reason?: string,
    always?: boolean,
  ) => void;
  undoToolDecision: (toolCallId: string) => void;
  decisions: Record<string, RecordedDecision>;
  /** The gated calls in the batch still to be sent, decided or not. */
  batchIds: string[];
  /** Server questions waiting for the owner, answered or not. */
  elicitations: PendingElicitation[];
  /** Record one question's answers; sent once every waiting question, of either kind, has one. */
  answerElicitation: (interruptId: string, responses: ElicitationResponses) => void;
  elicitationAnswers: Record<string, RecordedAnswer>;
  /** Cameron's own questions (`ask_owner`) waiting for the owner, answered or not. */
  questions: PendingQuestion[];
  answerQuestion: (interruptId: string, answer: OwnerAnswer) => void;
  /** Withdraw an answer that waits for the others. */
  undoQuestionAnswer: (interruptId: string) => void;
  questionAnswers: Record<string, RecordedOwnerAnswer>;
}

export interface RecordedAnswer {
  responses: ElicitationResponses;
  /** Sent to the server; no longer changeable. */
  sent: boolean;
}

export interface RecordedOwnerAnswer {
  answer: OwnerAnswer;
  sent: boolean;
}

const without = <T>(record: Record<string, T>, ids: string[]): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([id]) => !ids.includes(id)));

const markSent = <T extends { sent: boolean }>(record: Record<string, T>, ids: string[]) =>
  Object.fromEntries(
    Object.entries(record).map(([id, a]) => [id, ids.includes(id) ? { ...a, sent: true } : a]),
  );

export function useChatThread({ threadId }: UseChatThreadOptions): UseChatThreadReturn {
  const queryClient = useQueryClient();
  const streamRef = useRef<EventSource | null>(null);
  const currentMessageRef = useRef<MessageResponse | null>(null);
  const [sendError, setSendError] = useState<Error | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [decisions, setDecisions] = useState<Record<string, RecordedDecision>>({});
  const [elicitationAnswers, setElicitationAnswers] = useState<Record<string, RecordedAnswer>>({});
  const [questionAnswers, setQuestionAnswers] = useState<Record<string, RecordedOwnerAnswer>>({});
  // A thread this screen adopted at send time: its history is the stream's, never refetched here.
  const [adoptedId, setAdoptedId] = useState<string | null>(null);

  const [refusal, setRefusal] = useState<{ threadId: string; message: string } | null>(null);
  // The thread the server last said is running; an id, so it never applies to another thread.
  const [runningId, setRunningId] = useState<string | null>(null);
  const isRunningElsewhere = threadId !== null && runningId === threadId && !isSending;
  const isBusy = isSending || isRunningElsewhere;

  const loadThread = useCallback(
    async (id: string): Promise<MessageResponse[]> => {
      const shown = () => queryClient.getQueryData<MessageResponse[]>(["messages", id]) ?? [];
      // While this screen streams, the stream is the newer of the two.
      if (streamRef.current) return shown();
      const state = await fetchChatState(id);
      if (streamRef.current) return shown();
      setRunningId((current) => (state.running ? id : current === id ? null : current));
      return state.messages;
    },
    [queryClient],
  );

  const {
    data: messages = [],
    isLoading: isLoadingHistory,
    error: historyError,
    refetch: refetchMessagesQuery,
  } = useQuery<MessageResponse[]>({
    queryKey: ["messages", threadId],
    // An adopted thread's fetch could land after the server saved the message, beside its copy.
    enabled: !!threadId && threadId !== adoptedId,
    queryFn: () => (threadId ? loadThread(threadId) : Promise.resolve([])),
    refetchInterval: isRunningElsewhere ? RUNNING_REFRESH_MS : false,
  });

  // Fetch once the threadId becomes available. Skipped mid-stream: the new-chat screen adopts
  // its thread id during a send, where a refetch would clobber the optimistic messages.
  useEffect(() => {
    if (threadId && threadId !== adoptedId && !isSending) {
      void refetchMessagesQuery();
    }
    // `isSending` is deliberately not a dependency: fire on thread changes, not on send state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId, refetchMessagesQuery]);

  // Shared function to handle SSE streaming for both sendMessage and decideToolCall. Resolves once
  // the server has started the run; rejects with MessageNotSentError when it did not.
  const handleStreamResponse = useCallback(
    (streamParams: {
      threadId: string;
      text?: string;
      opts?: MessageOptions;
      onError?: () => void;
      /** The run started; `messageId` is the id the owner's message is saved under. */
      onAccepted?: (messageId: string) => void;
    }): Promise<void> => {
      const { threadId, text = "", opts, onError, onAccepted } = streamParams;
      let accepted = false;
      const started = Promise.withResolvers<void>();
      const accept = () => {
        accepted = true;
        started.resolve();
      };

      setIsSending(true);
      setSendError(null);
      setRefusal(null);

      // If another stream is active, close it before starting a new one
      if (streamRef.current) {
        try {
          streamRef.current.close();
        } catch {}
      }

      try {
        // Open SSE stream to generate the assistant response
        const stream = createMessageStream(threadId, text, opts);
        streamRef.current = stream;

        const finish = () => {
          setIsSending(false);
          currentMessageRef.current = null;
          stream.close();
          if (streamRef.current === stream) streamRef.current = null;
        };
        // What the server holds, in place of what this screen guessed. Clearing the adopted id
        // lets a new chat's history be read and refreshed like any other.
        const reload = () => {
          setAdoptedId(null);
          return queryClient.fetchQuery<MessageResponse[]>({
            queryKey: ["messages", threadId],
            queryFn: () => loadThread(threadId),
            staleTime: 0,
          });
        };

        stream.addEventListener("accepted", (event: Event) => {
          try {
            const { messageId } = JSON.parse((event as MessageEvent<string>).data);
            if (messageId) onAccepted?.(messageId);
          } catch {}
          accept();
        });

        // Nothing ran: say why, and show what the thread is really doing.
        stream.addEventListener("refused", (event: Event) => {
          let message = "Nothing was sent.";
          try {
            message = JSON.parse((event as MessageEvent<string>).data).message ?? message;
          } catch {}
          finish();
          onError?.();
          setRefusal({ threadId, message });
          started.reject(new MessageNotSentError(message));
          reload().catch(() => {});
        });

        stream.onmessage = (event: MessageEvent) => {
          try {
            // Parse streaming data - it comes as a complete MessageResponse object
            const messageResponse = JSON.parse(event.data) as MessageResponse;

            // Extract the data from the MessageResponse
            const data = messageResponse.data as AIMessageData;

            // A server can ask again under the same interrupt id; an earlier answer is not this one.
            const asked = data.pendingElicitations?.map((e) => e.interruptId);
            if (asked?.length) setElicitationAnswers((d) => without(d, asked));
            const askedByCameron = data.pendingQuestions?.map((q) => q.interruptId);
            if (askedByCameron?.length) setQuestionAnswers((d) => without(d, askedByCameron));

            // First chunk for this response id: create a new message entry
            if (!currentMessageRef.current || currentMessageRef.current.data.id !== data.id) {
              currentMessageRef.current = messageResponse;
              queryClient.setQueryData(["messages", threadId], (old: MessageResponse[] = []) => [
                ...old,
                currentMessageRef.current!,
              ]);
            } else {
              // Subsequent chunks: append content if it's a string, otherwise replace
              const currentData = currentMessageRef.current.data as AIMessageData;
              const newContent =
                typeof data.content === "string" && typeof currentData.content === "string"
                  ? currentData.content + data.content
                  : data.content;

              currentMessageRef.current = {
                ...currentMessageRef.current,
                data: {
                  ...currentData,
                  content: newContent,
                  // Update tool call data if present
                  ...(data.tool_calls && { tool_calls: data.tool_calls }),
                  ...(data.pendingToolCallIds && {
                    pendingToolCallIds: data.pendingToolCallIds,
                  }),
                  ...(data.pendingElicitations && {
                    pendingElicitations: data.pendingElicitations,
                  }),
                  ...(data.pendingQuestions && { pendingQuestions: data.pendingQuestions }),
                  ...(data.additional_kwargs && { additional_kwargs: data.additional_kwargs }),
                  ...(data.response_metadata && { response_metadata: data.response_metadata }),
                },
              };
              queryClient.setQueryData(["messages", threadId], (old: MessageResponse[] = []) => {
                // Find the in-flight assistant message by its stable response id
                const idx = old.findIndex((m) => m.data?.id === currentMessageRef.current!.data.id);
                // If it's not in the cache (race or refresh), keep existing state
                if (idx === -1) return old;
                // Immutable update so React Query subscribers are notified
                const clone = [...old];
                // Replace only the updated message entry with the latest accumulated content
                clone[idx] = currentMessageRef.current!;
                return clone;
              });
            }
          } catch {
            // Ignore malformed chunks to keep the stream alive
          }
        };

        stream.addEventListener("done", async () => {
          finish();
          accept();
        });

        stream.addEventListener("error", async (ev: Event) => {
          const showError = (error: RunError) =>
            queryClient.setQueryData(["messages", threadId], (old: MessageResponse[] = []) => [
              ...old,
              runErrorMessage(error),
            ]);
          try {
            // The server sends the same description it saves on the thread (runErrors.ts).
            const dataText = (ev as MessageEvent<string>)?.data;
            // No data: the connection itself failed, perhaps a session that has ended.
            if (!dataText) {
              void checkSessionAfterStreamError();
              finish();
              const lost: RunError = {
                code: "network",
                message: accepted
                  ? "The connection to Cameron dropped before the reply finished. Reload to see where it stopped."
                  : "The connection to Cameron dropped, so this may not have been sent. Check the chat before sending it again.",
                detail: "",
              };
              if (!accepted) {
                setRefusal({ threadId, message: lost.message });
                started.reject(new MessageNotSentError(lost.message));
              }
              // The run goes on without this screen: follow it from the server if it answers.
              reload().catch(() => showError(lost));
              return;
            }
            let parsed: Partial<RunError> | null = null;
            try {
              parsed = dataText ? JSON.parse(dataText) : null;
            } catch {
              parsed = null;
            }
            showError({
              code: parsed?.code ?? "unknown",
              message: parsed?.message ?? "Something went wrong and Cameron couldn't finish.",
              detail: parsed?.detail ?? "",
            });
            // Failed before the run started: the message was never saved, so the box keeps it.
            if (!accepted) started.reject(new MessageNotSentError(parsed?.message ?? "Not sent."));
          } finally {
            // Always clean up the stream and flags on error
            finish();
            onError?.();
          }
        });
      } catch (err: unknown) {
        // Network/setup failure before the stream started: capture and expose the error
        setSendError(err as Error);
        onError?.();
        setIsSending(false);
        currentMessageRef.current = null;
        started.reject(new MessageNotSentError((err as Error).message));
      }
      return started.promise;
    },
    [queryClient, loadThread],
  );

  const sendMessage = useCallback(
    async (text: string, opts?: MessageOptions) => {
      const target = opts?.targetThreadId ?? threadId;
      // Guard: require a thread to target
      if (!target) return;
      if (target !== threadId) setAdoptedId(target);

      // Optimistic UI: append the user's message immediately
      const tempId = `temp-${Date.now()}`;
      const userMessage: MessageResponse = {
        type: "human",
        data: {
          id: tempId,
          content: text,
          attachments: opts?.attachments,
        },
      };
      // An earlier failure is superseded by this turn; the server clears its copy too.
      queryClient.setQueryData(["messages", target], (old: MessageResponse[] = []) => [
        ...old.filter((m) => m.type !== "error"),
        userMessage,
      ]);

      // Handle the streaming response
      try {
        await handleStreamResponse({
          threadId: target,
          text,
          opts,
          // What the message used is looked up by this id.
          onAccepted: (messageId) =>
            queryClient.setQueryData(["messages", target], (old: MessageResponse[] = []) =>
              old.map((m) =>
                m.data.id === tempId
                  ? ({ ...m, data: { ...m.data, id: messageId } } as MessageResponse)
                  : m,
              ),
            ),
        });
      } catch (error) {
        // Still in the message box, so not in the thread too.
        queryClient.setQueryData(["messages", target], (old: MessageResponse[] = []) =>
          old.filter((m) => m.data.id !== tempId),
        );
        throw error;
      }
    },
    [threadId, queryClient, handleStreamResponse],
  );

  // A sent decision stays recorded: a denied call gets no live result, so its id stays in the
  // pending marker until the next history load, and must not count toward a new batch.
  const batchIds = useMemo(
    () => pendingApprovalIds(messages).filter((id) => !decisions[id]?.sent),
    [messages, decisions],
  );

  const decideToolCall = useCallback(
    (toolCallId: string, action: ApprovalDecision, reason?: string, always = false) => {
      if (!threadId || isBusy || !batchIds.includes(toolCallId)) return;

      const note = action === "deny" ? reason?.trim() : undefined;
      const next: Record<string, RecordedDecision> = {
        ...decisions,
        [toolCallId]: {
          decision: action,
          sent: false,
          ...(always && action === "allow" && { always }),
          ...(note && { reason: note }),
        },
      };
      if (!batchIds.every((id) => next[id])) {
        setDecisions(next);
        return;
      }

      // Every call in the batch is decided: send them together, one decision per call id.
      const batch = Object.fromEntries(
        batchIds.map((id) => [id, toWireDecision(next[id].decision, next[id].reason)]),
      );
      const names = new Map(pendingApprovalCalls(messages).map((c) => [c.callId, c.name]));
      const alwaysAllow = [
        ...new Set(
          batchIds
            .filter((id) => next[id].always && next[id].decision === "allow")
            .map((id) => names.get(id))
            .filter((n): n is string => !!n),
        ),
      ];
      const anyDenied = batchIds.some((id) => next[id].decision === "deny");
      const sent = Object.fromEntries(
        batchIds.map((id) => [
          id,
          { ...next[id], sent: true, heldBack: anyDenied && next[id].decision === "allow" },
        ]),
      );
      setDecisions({ ...next, ...sent });

      void handleStreamResponse({
        threadId,
        text: "",
        opts: {
          decisions: batch,
          // The tools of calls approved with "Always allow in chat", once each.
          ...(alwaysAllow.length > 0 && { alwaysAllow }),
        },
        // Refused or failed: nothing resumed, so the batch is undecided again.
        onError: () =>
          setDecisions((d) =>
            Object.fromEntries(Object.entries(d).filter(([id]) => !batchIds.includes(id))),
          ),
        // Its refusal is the notice above the message box.
      }).catch(() => {});
    },
    [threadId, isBusy, batchIds, decisions, messages, handleStreamResponse],
  );

  // Questions still to answer: an answered one stays recorded until it is asked again.
  const elicitations = useMemo(() => pendingElicitationsIn(messages), [messages]);
  const questions = useMemo(() => pendingQuestionsIn(messages), [messages]);
  const waitingElicitations = useMemo(
    () => elicitations.map((e) => e.interruptId).filter((id) => !elicitationAnswers[id]?.sent),
    [elicitations, elicitationAnswers],
  );
  const waitingQuestions = useMemo(
    () => questions.map((q) => q.interruptId).filter((id) => !questionAnswers[id]?.sent),
    [questions, questionAnswers],
  );

  // A step can hold a server's question and Cameron's own: one resume answers them all, so
  // nothing is sent until every one has an answer.
  const recordAnswers = useCallback(
    (server: Record<string, RecordedAnswer>, own: Record<string, RecordedOwnerAnswer>) => {
      if (!threadId) return;
      const complete =
        waitingElicitations.every((id) => server[id]) && waitingQuestions.every((id) => own[id]);
      if (!complete) {
        setElicitationAnswers(server);
        setQuestionAnswers(own);
        return;
      }
      setElicitationAnswers(markSent(server, waitingElicitations));
      setQuestionAnswers(markSent(own, waitingQuestions));
      // Answered: the markers are done. One that is asked again comes with a fresh one.
      queryClient.setQueryData(["messages", threadId], (old: MessageResponse[] = []) =>
        old.filter((m) => {
          if (m.type !== "ai") return true;
          const data = m.data as AIMessageData;
          return !data.pendingElicitations?.length && !data.pendingQuestions?.length;
        }),
      );
      void handleStreamResponse({
        threadId,
        text: "",
        opts: {
          ...(waitingElicitations.length > 0 && {
            answers: Object.fromEntries(
              waitingElicitations.map((id) => [id, server[id].responses]),
            ),
          }),
          ...(waitingQuestions.length > 0 && {
            questions: Object.fromEntries(waitingQuestions.map((id) => [id, own[id].answer])),
          }),
        },
        // Refused or failed: reload what the thread is really waiting on, unanswered again.
        onError: () => {
          setElicitationAnswers((d) => without(d, waitingElicitations));
          setQuestionAnswers((d) => without(d, waitingQuestions));
          void refetchMessagesQuery();
        },
      }).catch(() => {});
    },
    [
      threadId,
      waitingElicitations,
      waitingQuestions,
      handleStreamResponse,
      queryClient,
      refetchMessagesQuery,
    ],
  );

  const answerElicitation = useCallback(
    (interruptId: string, responses: ElicitationResponses) => {
      if (isBusy || !waitingElicitations.includes(interruptId)) return;
      recordAnswers(
        { ...elicitationAnswers, [interruptId]: { responses, sent: false } },
        questionAnswers,
      );
    },
    [isBusy, waitingElicitations, elicitationAnswers, questionAnswers, recordAnswers],
  );

  const answerQuestion = useCallback(
    (interruptId: string, answer: OwnerAnswer) => {
      if (isBusy || !waitingQuestions.includes(interruptId)) return;
      recordAnswers(elicitationAnswers, {
        ...questionAnswers,
        [interruptId]: { answer, sent: false },
      });
    },
    [isBusy, waitingQuestions, elicitationAnswers, questionAnswers, recordAnswers],
  );

  const undoQuestionAnswer = useCallback((interruptId: string) => {
    setQuestionAnswers((d) => (d[interruptId]?.sent ? d : without(d, [interruptId])));
  }, []);

  const undoToolDecision = useCallback((toolCallId: string) => {
    setDecisions((d) => {
      if (!d[toolCallId] || d[toolCallId].sent) return d;
      const rest = { ...d };
      delete rest[toolCallId];
      return rest;
    });
  }, []);

  useEffect(
    () => () => {
      if (streamRef.current) {
        try {
          streamRef.current.close();
        } catch {}
      }
    },
    [],
  );

  return {
    messages,
    isLoadingHistory,
    isRunningElsewhere,
    notice: refusal && refusal.threadId === threadId ? refusal.message : null,
    isSending,
    historyError: historyError as Error | null,
    sendError,
    sendMessage,
    refetchMessages: refetchMessagesQuery,
    decideToolCall,
    undoToolDecision,
    decisions,
    batchIds,
    elicitations,
    answerElicitation,
    elicitationAnswers,
    questions,
    answerQuestion,
    undoQuestionAnswer,
    questionAnswers,
  };
}
