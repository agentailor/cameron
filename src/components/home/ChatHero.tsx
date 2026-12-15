"use client";
import { MessageInput } from "@/components/MessageInput";
import { NotConfiguredNotice } from "@/components/NotConfiguredNotice";
import type { MessageOptions } from "@/types/message";

export type SendMessage = (message: string, opts?: MessageOptions) => Promise<void>;

/** An empty chat: what a new owner sees, and Home with nothing about tasks to show. */
export const ChatHero = ({
  onSend,
  isSending,
  isConfigured,
  starter,
  draftKey,
}: {
  onSend: SendMessage;
  isSending: boolean;
  isConfigured: boolean;
  starter?: string;
  draftKey: string;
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
        <MessageInput
          onSendMessage={onSend}
          isLoading={isSending}
          initialText={starter}
          draftKey={draftKey}
        />
      ) : (
        <NotConfiguredNotice />
      )}
    </div>
  </div>
);
