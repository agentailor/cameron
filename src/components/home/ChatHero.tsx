"use client";
import { MessageInput } from "@/components/MessageInput";
import { NotConfiguredNotice } from "@/components/NotConfiguredNotice";
import type { MessageOptions } from "@/types/message";

export type SendMessage = (message: string, opts?: MessageOptions) => Promise<void>;

export const EXAMPLE_PROMPTS = [
  "What did I spend on dining last month?",
  "Log a €12 coffee at Blue Bottle",
  "Top 5 merchants this year",
];

export const ExamplePrompts = ({ onSend }: { onSend: SendMessage }) => (
  <div className="flex flex-wrap gap-2">
    {EXAMPLE_PROMPTS.map((example) => (
      <button
        key={example}
        type="button"
        onClick={() => onSend(example, { tools: [] })}
        className="border-border text-muted-foreground hover:border-brand hover:text-foreground cursor-pointer rounded-full border px-3 py-1.5 text-[13px] transition-colors"
      >
        {example}
      </button>
    ))}
  </div>
);

/** An empty chat: what a new owner sees, and Home with nothing about tasks to show. */
export const ChatHero = ({
  onSend,
  isSending,
  isConfigured,
  starter,
}: {
  onSend: SendMessage;
  isSending: boolean;
  isConfigured: boolean;
  starter?: string;
}) => (
  <div className="flex flex-1 items-center justify-center">
    <div className="w-full max-w-3xl px-4">
      <div className="mb-6">
        <p className="text-brand-dim mb-2 font-mono text-[11px] tracking-[0.2em] uppercase">
          Cameron
        </p>
        <h1 className="text-foreground text-3xl font-bold tracking-tight">
          Ask anything about your money.
        </h1>
        <p className="text-muted-foreground mt-2.5 leading-relaxed">
          Log expenses, import a bank export, or dig into where it all went. Nothing is written
          without your approval, and your data never leaves this machine.
        </p>
      </div>
      {isConfigured ? (
        <>
          <MessageInput onSendMessage={onSend} isLoading={isSending} initialText={starter} />
          <div className="mt-4">
            <ExamplePrompts onSend={onSend} />
          </div>
        </>
      ) : (
        <NotConfiguredNotice />
      )}
    </div>
  </div>
);
