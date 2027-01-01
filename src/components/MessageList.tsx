import type {
  ElicitationCallbacks,
  MessageResponse,
  QuestionCallbacks,
  ToolApprovalCallbacks,
} from "@/types/message";
import type { PendingElicitation } from "@/lib/mcp/elicitation";
import { HumanMessage } from "./HumanMessage";
import { AIMessage } from "./AIMessage";
import { ErrorMessage } from "./ErrorMessage";
import { ModelChangeLine } from "./ModelChangeLine";
import { Fragment, useEffect, useMemo, useRef, type ReactNode } from "react";
import { buildThreadItems, turnEnds, type ThreadItem } from "@/services/toolActivity";
import type { TurnUsage } from "@/types/usage";
import { TurnUsageLine } from "./usage/TurnUsageLine";
import dynamic from "next/dynamic";

const ElicitationCard = dynamic(() => import("./ElicitationCard").then((m) => m.ElicitationCard), {
  ssr: false,
});

const ToolActivityGroupCard = dynamic(
  () => import("./ToolActivityGroup").then((m) => m.ToolActivityGroupCard),
  {
    ssr: false,
    loading: () => (
      <div className="border-border bg-muted/30 text-muted-foreground rounded-lg border px-4 py-2.5 font-mono text-xs">
        loading tools…
      </div>
    ),
  },
);

interface MessageListProps {
  messages: MessageResponse[];
  approvalCallbacks?: ToolApprovalCallbacks;
  elicitationCallbacks?: ElicitationCallbacks;
  /** Every waiting server question; one not matched to a call renders after the thread. */
  elicitations?: PendingElicitation[];
  /** Shows Cameron's own questions on their calls; without it, a call only says it waits. */
  questionCallbacks?: QuestionCallbacks;
  /** A response is streaming: a call without a result may still be running. */
  isSending?: boolean;
  /** Follow new messages to the bottom; off for a record read in place (the run page). */
  autoScroll?: boolean;
  /** What answering each of the owner's messages used, shown where its answer ends. */
  usage?: TurnUsage[];
}

const MessageList = ({
  messages,
  approvalCallbacks,
  elicitationCallbacks,
  elicitations = [],
  questionCallbacks,
  isSending = false,
  autoScroll = true,
  usage,
}: MessageListProps) => {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (autoScroll) bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    // `usage` too: its lines arrive after the messages and add to the height.
  }, [messages, usage, autoScroll]);

  // Dedup, plus pairing of each call with its result; see services/toolActivity.ts.
  const items = useMemo(
    () => buildThreadItems(messages, { settled: !isSending }),
    [messages, isSending],
  );

  const ends = useMemo(() => turnEnds(items), [items]);
  const usageAfter = (item: ThreadItem) => {
    // The last answer's figures aren't final while it is being written.
    if (isSending && item === items.at(-1)) return null;
    const turn = ends.get(item.id);
    const used = turn && usage?.find((u) => u.messageId === turn);
    return used ? <TurnUsageLine usage={used} /> : null;
  };

  const renderItem = (item: ThreadItem): ReactNode => {
    if (item.kind === "tools") {
      return (
        <ToolActivityGroupCard
          key={item.id}
          activities={item.activities}
          approvalCallbacks={approvalCallbacks}
          elicitationCallbacks={elicitationCallbacks}
          questionCallbacks={questionCallbacks}
        />
      );
    }

    if (item.kind === "modelChange") {
      return <ModelChangeLine key={item.id} from={item.from} to={item.to} />;
    }

    const { message } = item;
    if (message.type === "human") {
      return <HumanMessage key={item.id} message={message} />;
    } else if (message.type === "ai") {
      return <AIMessage key={item.id} message={message} />;
    } else if (message.type === "error") {
      return <ErrorMessage key={item.id} message={message} />;
    }
    return null;
  };

  return (
    <div className="mx-auto w-full max-w-3xl min-w-0 space-y-6">
      {items.map((item) => (
        <Fragment key={item.id}>
          {renderItem(item)}
          {usageAfter(item)}
        </Fragment>
      ))}
      {elicitationCallbacks &&
        elicitations
          .filter((e) => !e.toolCallId)
          .map((e) => (
            <ElicitationCard
              key={`ask-${e.interruptId}`}
              elicitation={e}
              callbacks={elicitationCallbacks}
            />
          ))}
      <div ref={bottomRef} className="h-px" />
    </div>
  );
};

export default MessageList;
