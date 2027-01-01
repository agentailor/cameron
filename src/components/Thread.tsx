"use client";
import { MessageInput, type UnsentMessage } from "./MessageInput";
import MessageList from "./MessageList";
import { MessageNotSentError, useChatThread } from "@/hooks/useChatThread";
import { useThreads } from "@/hooks/useThreads";
import { useThreadUsage } from "@/hooks/useThreadUsage";
import { ChatUsageGauge } from "./usage/ChatUsageGauge";
import { countMessages } from "@/lib/chat/limits";
import { Loader2 } from "lucide-react";
import { ScrollArea } from "./ui/scroll-area";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type {
  ElicitationCallbacks,
  MessageOptions,
  QuestionCallbacks,
  ToolApprovalCallbacks,
} from "@/types/message";
import { useModelSettings } from "@/hooks/useModelSettings";
import { ChatModelContext, threadModelKey } from "@/hooks/useChatModel";
import type { ModelRef } from "@/types/model";
import { NotConfiguredNotice } from "./NotConfiguredNotice";
import { deriveThreadTitle } from "@/lib/format/threadTitle";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { alwaysAllowable as alwaysAllowableTools } from "@/lib/tasks/grantsView";
import { CHAT_GRANTS_QUERY_KEY, fetchChatGrants } from "@/services/chatGrantsService";
import { ChatHero, type SendMessage } from "./home/ChatHero";
import { draftKeyFor, saveDraft } from "@/lib/chat/drafts";

export interface EmptyThreadProps {
  onSend: SendMessage;
  isSending: boolean;
  isConfigured: boolean;
  /** Text a link asked the message box to start with. */
  starter?: string;
  /** Where the message box keeps unsent text (the new-chat screen's own key until a thread). */
  draftKey: string;
}

interface ThreadProps {
  /** null on the new-chat screen: no thread exists until the first message is sent. */
  threadId: string | null;
  /** Shown until the first message; the chat hero by default. Home passes itself. */
  renderEmpty?: (props: EmptyThreadProps) => ReactNode;
}

/** Above the message box: a run this screen isn't streaming, and why something wasn't sent. */
const ChatStatus = ({ running, notice }: { running: boolean; notice: string | null }) => (
  <div role="status" className="text-muted-foreground text-[13px]">
    {notice && <p className="text-foreground m-0 mb-2">{notice}</p>}
    {running && (
      <p className="m-0 mb-2 flex items-center gap-2">
        <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />
        Cameron is working on this chat…
      </p>
    )}
  </div>
);

export const Thread = ({ threadId, renderEmpty }: ThreadProps) => {
  // The thread this screen is showing. On `/` it starts null and is adopted at send time.
  const [activeId, setActiveId] = useState<string | null>(threadId);
  useEffect(() => setActiveId(threadId), [threadId]);

  const {
    messages,
    isLoadingHistory,
    isRunningElsewhere,
    notice,
    isSending,
    sendMessage,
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
  } = useChatThread({ threadId: activeId });
  const usage = useThreadUsage(activeId, isSending || isRunningElsewhere);
  // What the owner may always allow in chat: what the grants editor lists as grantable.
  const { data: grants } = useQuery({
    queryKey: CHAT_GRANTS_QUERY_KEY,
    queryFn: fetchChatGrants,
    refetchOnWindowFocus: false,
  });
  const alwaysAllowable = useMemo(
    () => new Set(grants ? alwaysAllowableTools(grants) : []),
    [grants],
  );
  const approvalCallbacks = useMemo<ToolApprovalCallbacks>(
    () => ({
      onApprove: (id) => decideToolCall(id, "allow"),
      onApproveAlways: (id) => decideToolCall(id, "allow", undefined, true),
      canAlwaysAllow: (name) => alwaysAllowable.has(name),
      alwaysAllowScope: "chat",
      onDeny: (id, reason) => decideToolCall(id, "deny", reason),
      onUndo: undoToolDecision,
      decisions,
      undecided: batchIds.filter((id) => !decisions[id]).length,
      batchSize: batchIds.length,
    }),
    [decideToolCall, undoToolDecision, decisions, batchIds, alwaysAllowable],
  );
  // Of either kind: they are answered together.
  const unanswered =
    elicitations.filter((e) => !elicitationAnswers[e.interruptId]).length +
    questions.filter((q) => !questionAnswers[q.interruptId]).length;
  const elicitationCallbacks = useMemo<ElicitationCallbacks>(
    () => ({
      onAnswer: answerElicitation,
      answered: elicitationAnswers,
      unanswered,
      busy: isSending || isRunningElsewhere,
    }),
    [answerElicitation, elicitationAnswers, unanswered, isSending, isRunningElsewhere],
  );
  const questionCallbacks = useMemo<QuestionCallbacks>(
    () => ({
      onAnswer: answerQuestion,
      onChange: undoQuestionAnswer,
      answered: questionAnswers,
      unanswered,
      busy: isSending || isRunningElsewhere,
      scope: "chat",
    }),
    [
      answerQuestion,
      undoQuestionAnswer,
      questionAnswers,
      unanswered,
      isSending,
      isRunningElsewhere,
    ],
  );
  const { createThread } = useThreads();
  const queryClient = useQueryClient();
  const [pendingModel, setPendingModel] = useState<ModelRef | null>(null);
  const modelScope = useMemo(
    () => ({ threadId: activeId, pending: pendingModel, setPending: setPendingModel }),
    [activeId, pendingModel],
  );
  const { settings } = useModelSettings();
  const isConfigured = settings?.configured ?? true;
  // Guards against a double-send racing two thread creations before the URL has been adopted.
  const creatingRef = useRef<Promise<string> | null>(null);

  // What a refused send leaves for the message box: the first message of an empty chat swaps the
  // welcome screen's box for the thread's, so the box it was typed in may be gone.
  const [unsent, setUnsent] = useState<(UnsentMessage & { threadId: string }) | null>(null);
  const sendOrKeep = async (target: string, message: string, opts?: MessageOptions) => {
    setUnsent(null);
    try {
      await sendMessage(message, opts);
    } catch (error) {
      if (error instanceof MessageNotSentError) {
        saveDraft(draftKeyFor(target), message);
        setUnsent({ threadId: target, text: message, attachments: opts?.attachments ?? [] });
      }
      throw error;
    }
  };

  const handleSendMessage = async (message: string, opts?: MessageOptions) => {
    if (activeId) {
      await sendOrKeep(activeId, message, opts);
      return;
    }

    // Created at send time, so an abandoned visit to `/` leaves no empty row behind.
    if (!creatingRef.current) {
      const title = deriveThreadTitle(
        message,
        opts?.attachments?.map((file) => file.name),
      );
      creatingRef.current = createThread(title, pendingModel).then((t) => {
        queryClient.setQueryData(threadModelKey(t.id), pendingModel);
        return t.id;
      });
      // A failed attempt isn't reused: the next send tries again.
      creatingRef.current.catch(() => (creatingRef.current = null));
    }
    const newId = await creatingRef.current;

    // replaceState, not a router navigation: navigating would remount this subtree and tear
    // down the EventSource mid-stream.
    window.history.replaceState(null, "", `/thread/${newId}`);
    setActiveId(newId);
    setPendingModel(null);

    await sendOrKeep(newId, message, { ...opts, targetThreadId: newId });
  };

  const draftKey = draftKeyFor(activeId);

  if (isLoadingHistory) {
    return (
      <div className="bg-background/95 supports-backdrop-filter:bg-background/60 absolute inset-0 flex items-center justify-center backdrop-blur">
        <Loader2 className="text-primary h-8 w-8 animate-spin" />
        <p className="text-muted-foreground mt-2">Loading conversation history...</p>
      </div>
    );
  }

  return (
    <ChatModelContext.Provider value={modelScope}>
      <div className="absolute inset-0 flex flex-col">
        {/* An empty chat with something to say about it still needs the status line. */}
        {messages.length > 0 || isRunningElsewhere || notice ? (
          <>
            <div className="min-h-0 flex-1">
              {/* Radix renders its viewport as `display: table; min-width: 100%`, and a table sizes
                to its widest content — so a wide tool payload stretches the whole thread column
                instead of scrolling inside its own box. Forcing the inner table to `block` keeps
                the column at the viewport width. */}
              <ScrollArea className="h-full [&>[data-slot=scroll-area-viewport]>div]:block!">
                <div className="min-w-0 space-y-4 px-4 py-4">
                  <MessageList
                    messages={messages}
                    approvalCallbacks={approvalCallbacks}
                    elicitationCallbacks={elicitationCallbacks}
                    elicitations={elicitations}
                    questionCallbacks={questionCallbacks}
                    isSending={isSending || isRunningElsewhere}
                    usage={usage?.turns}
                  />
                </div>
              </ScrollArea>
            </div>
            <div className="shrink-0">
              <div className="w-full p-4 pb-6">
                <div className="mx-auto max-w-3xl">
                  <ChatStatus running={isRunningElsewhere} notice={notice} />
                  {isConfigured ? (
                    <MessageInput
                      onSendMessage={handleSendMessage}
                      isLoading={isSending || isRunningElsewhere}
                      unsent={unsent?.threadId === activeId ? unsent : null}
                      draftKey={draftKey}
                      gauge={<ChatUsageGauge usage={usage} messages={countMessages(messages)} />}
                    />
                  ) : (
                    <NotConfiguredNotice />
                  )}
                </div>
              </div>
            </div>
          </>
        ) : renderEmpty ? (
          renderEmpty({ onSend: handleSendMessage, isSending, isConfigured, draftKey })
        ) : (
          <ChatHero
            onSend={handleSendMessage}
            isSending={isSending}
            isConfigured={isConfigured}
            draftKey={draftKey}
          />
        )}
      </div>
    </ChatModelContext.Provider>
  );
};
