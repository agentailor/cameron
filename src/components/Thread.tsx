"use client";
import { MessageInput } from "./MessageInput";
import MessageList from "./MessageList";
import { useChatThread } from "@/hooks/useChatThread";
import { useThreads } from "@/hooks/useThreads";
import { Loader2 } from "lucide-react";
import { ScrollArea } from "./ui/scroll-area";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ElicitationCallbacks, MessageOptions, ToolApprovalCallbacks } from "@/types/message";
import { useModelSettings } from "@/hooks/useModelSettings";
import { NotConfiguredNotice } from "./NotConfiguredNotice";
import { deriveThreadTitle } from "@/lib/format/threadTitle";
import { useQuery } from "@tanstack/react-query";
import { alwaysAllowable as alwaysAllowableTools } from "@/lib/tasks/grantsView";
import { CHAT_GRANTS_QUERY_KEY, fetchChatGrants } from "@/services/chatGrantsService";
import { ChatHero, type SendMessage } from "./home/ChatHero";
import { draftKeyFor } from "@/lib/chat/drafts";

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

export const Thread = ({ threadId, renderEmpty }: ThreadProps) => {
  // The thread this screen is showing. On `/` it starts null and is adopted at send time.
  const [activeId, setActiveId] = useState<string | null>(threadId);
  useEffect(() => setActiveId(threadId), [threadId]);

  const {
    messages,
    isLoadingHistory,
    isSending,
    sendMessage,
    decideToolCall,
    undoToolDecision,
    decisions,
    batchIds,
    elicitations,
    answerElicitation,
    elicitationAnswers,
  } = useChatThread({ threadId: activeId });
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
  const elicitationCallbacks = useMemo<ElicitationCallbacks>(
    () => ({
      onAnswer: answerElicitation,
      answered: elicitationAnswers,
      unanswered: elicitations.filter((e) => !elicitationAnswers[e.interruptId]).length,
      busy: isSending,
    }),
    [answerElicitation, elicitationAnswers, elicitations, isSending],
  );
  const { createThread } = useThreads();
  const { settings } = useModelSettings();
  const isConfigured = settings?.configured ?? true;
  // Guards against a double-send racing two thread creations before the URL has been adopted.
  const creatingRef = useRef<Promise<string> | null>(null);

  const handleSendMessage = async (message: string, opts?: MessageOptions) => {
    if (activeId) {
      await sendMessage(message, opts);
      return;
    }

    // Created at send time, so an abandoned visit to `/` leaves no empty row behind.
    if (!creatingRef.current) {
      creatingRef.current = createThread(deriveThreadTitle(message)).then((t) => t.id);
    }
    const newId = await creatingRef.current;

    // replaceState, not a router navigation: navigating would remount this subtree and tear
    // down the EventSource mid-stream.
    window.history.replaceState(null, "", `/thread/${newId}`);
    setActiveId(newId);

    await sendMessage(message, { ...opts, targetThreadId: newId });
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
    <div className="absolute inset-0 flex flex-col">
      {messages.length > 0 ? (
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
                  isSending={isSending}
                />
              </div>
            </ScrollArea>
          </div>
          <div className="shrink-0">
            <div className="w-full p-4 pb-6">
              <div className="mx-auto max-w-3xl">
                {isConfigured ? (
                  <MessageInput
                    onSendMessage={handleSendMessage}
                    isLoading={isSending}
                    draftKey={draftKey}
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
  );
};
