/** What a channel can do. The app decides what each capability allows; see the README. */
export interface ChannelCapabilities {
  send: boolean;
  receive: boolean;
  /** Interactive replies (buttons). Email: false. */
  buttons: boolean;
  /** The provider proves who sent a message (e.g. DMARC/DKIM verdicts from its receiver). */
  authenticatesSender: boolean;
}

/** One sender check, as the provider's receiving server reported it. */
export type AuthResult = "pass" | "fail" | "neutral" | "unknown";

/**
 * Sender authentication. Set by the provider's receiver, never read from the message's own
 * headers. Only `dmarc` decides the verdict; `spf` and `dkim` are informational.
 */
export interface SenderAuth {
  spf: AuthResult;
  dkim: AuthResult;
  dmarc: AuthResult;
}

/**
 * `owner`: the owner's address, and the provider proved it. `unverified`: the owner's address,
 * not proven. `stranger`: anyone else; never handed to the app.
 */
export type SenderVerdict = "owner" | "unverified" | "stranger";

export type ScanResult = "pass" | "fail" | "unknown";

export interface InboundAttachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  /** Fetched on demand: provider links expire, so nothing holds on to one. */
  download(signal?: AbortSignal): Promise<Uint8Array>;
}

/** A message as the adapter fetched it, before the package judges the sender. */
export interface FetchedMessage {
  /** The provider's id; unique per channel. */
  id: string;
  /** The provider's conversation id; replies go back into it. */
  threadId: string;
  receivedAt: Date;
  /** The raw From value, e.g. `Ada <ada@example.com>`. */
  from: string;
  /** `null` when the provider gave no verdict for this message. */
  auth: SenderAuth | null;
  subject: string;
  text: string;
  html?: string;
  attachments: InboundAttachment[];
  /** The provider's malware scan of the message, if it has one. */
  malware?: ScanResult;
}

/** What the app's handler receives: never a stranger's message. */
export interface InboundMessage extends Omit<FetchedMessage, "from"> {
  channel: string;
  /** The parsed, lowercased sender address (always the owner's). */
  from: string;
  verdict: Exclude<SenderVerdict, "stranger">;
}

export interface OutboundMessage {
  subject: string;
  text: string;
  html?: string;
  /** The same key never sends twice (where the provider supports it), e.g. `run-123:paused`. */
  idempotencyKey?: string;
}

/** Where a reply goes: the message it answers. */
export type ReplyTarget = Pick<InboundMessage, "id" | "threadId">;

/**
 * A provider. The package fills `to` itself (always the owner), so callers of the channel can't
 * address anyone else.
 */
export interface ChannelAdapter {
  /** Stable id, e.g. "email". Keys the store and the app's grants. */
  name: string;
  capabilities: ChannelCapabilities;
  /**
   * Ids of recent inbound messages, any order. Already-seen ids are fine: the store dedupes. May
   * skip anything received before `since`; the poller drops those either way.
   */
  listRecent(signal: AbortSignal, opts?: { since?: Date }): Promise<string[]>;
  fetch(id: string, signal: AbortSignal): Promise<FetchedMessage>;
  send(input: { to: string; message: OutboundMessage }): Promise<{ id: string }>;
  /**
   * Answer `target` in its thread if that reaches one of `owners` and nobody else; otherwise send
   * a new message to `to` (the first owner address).
   */
  reply(input: {
    to: string;
    owners: readonly string[];
    target: ReplyTarget;
    message: OutboundMessage;
  }): Promise<{ id: string }>;
}

export type ClaimStatus = "processing" | "handled" | "failed" | "rejected";

export interface ClaimedMessage {
  channel: string;
  messageId: string;
  threadId: string;
  verdict: SenderVerdict;
  receivedAt: Date;
  claimedAt: Date;
  status: ClaimStatus;
  error?: string;
  settledAt?: Date;
}

export type NewClaim = Pick<
  ClaimedMessage,
  "channel" | "messageId" | "threadId" | "verdict" | "receivedAt" | "claimedAt"
>;

/** Persistence the poller needs. The app implements it over its own database. */
export interface ChannelStore {
  /** Which of `ids` were ever claimed on this channel. */
  known(channel: string, ids: readonly string[]): Promise<Set<string>>;
  /** Insert a `processing` claim unless (channel, messageId) exists. Must be atomic. */
  claim(input: NewClaim): Promise<boolean>;
  /** Compare-and-set from `processing`. False if the claim was already settled. */
  settle(
    channel: string,
    messageId: string,
    write: { status: Exclude<ClaimStatus, "processing">; error?: string; settledAt: Date },
  ): Promise<boolean>;
  /** Remove a claim still `processing`, for a message whose handler never started. */
  release(channel: string, messageId: string): Promise<boolean>;
  /** Claims still `processing`, oldest first. */
  listProcessing(channel: string): Promise<ClaimedMessage[]>;
}

export interface Clock {
  now(): Date;
}
