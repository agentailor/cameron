import type {
  ChannelAdapter,
  ChannelCapabilities,
  ChannelStore,
  ClaimedMessage,
  Clock,
  FetchedMessage,
  NewClaim,
  OutboundMessage,
  ReplyTarget,
} from "./types";

/** In-memory `ChannelStore` for tests, honouring the same contract a database store must. */
export class MemoryChannelStore implements ChannelStore {
  claims: ClaimedMessage[] = [];

  async known(channel: string, ids: readonly string[]) {
    return new Set(
      this.claims
        .filter((c) => c.channel === channel && ids.includes(c.messageId))
        .map((c) => c.messageId),
    );
  }

  async claim(input: NewClaim) {
    const taken = this.claims.some(
      (c) => c.channel === input.channel && c.messageId === input.messageId,
    );
    if (taken) return false;
    this.claims.push({ ...input, status: "processing" });
    return true;
  }

  async settle(
    channel: string,
    messageId: string,
    write: Pick<ClaimedMessage, "status" | "error" | "settledAt">,
  ) {
    const claim = this.find(channel, messageId);
    if (!claim || claim.status !== "processing") return false;
    Object.assign(claim, write);
    return true;
  }

  async release(channel: string, messageId: string) {
    const index = this.claims.findIndex(
      (c) => c.channel === channel && c.messageId === messageId && c.status === "processing",
    );
    if (index < 0) return false;
    this.claims.splice(index, 1);
    return true;
  }

  async listProcessing(channel: string) {
    return this.claims
      .filter((c) => c.channel === channel && c.status === "processing")
      .sort((a, b) => a.claimedAt.getTime() - b.claimedAt.getTime())
      .map((c) => ({ ...c }));
  }

  find(channel: string, messageId: string): ClaimedMessage | undefined {
    return this.claims.find((c) => c.channel === channel && c.messageId === messageId);
  }

  /** A claim as a previous process might have left it. */
  seed(claim: Partial<ClaimedMessage> & Pick<ClaimedMessage, "messageId" | "claimedAt">) {
    const full: ClaimedMessage = {
      channel: "email",
      threadId: `thread-${claim.messageId}`,
      verdict: "owner",
      receivedAt: claim.claimedAt,
      status: "processing",
      ...claim,
    };
    this.claims.push(full);
    return full;
  }
}

export const EMAIL_CAPABILITIES: ChannelCapabilities = {
  send: true,
  receive: true,
  buttons: false,
  authenticatesSender: true,
};

export interface SentMessage {
  to: string;
  message: OutboundMessage;
  target?: ReplyTarget;
}

/** An adapter over an in-memory mailbox. `deliver` adds inbound mail; `sent` records outbound. */
export class FakeAdapter implements ChannelAdapter {
  readonly name: string;
  readonly capabilities: ChannelCapabilities;
  inbox: FetchedMessage[] = [];
  sent: SentMessage[] = [];
  fetches: string[] = [];
  /** Ids whose fetch throws, e.g. a provider outage. */
  failingFetches = new Set<string>();
  listError: Error | null = null;
  private seq = 0;

  constructor(opts: { name?: string; capabilities?: Partial<ChannelCapabilities> } = {}) {
    this.name = opts.name ?? "email";
    this.capabilities = { ...EMAIL_CAPABILITIES, ...opts.capabilities };
  }

  deliver(message: Partial<FetchedMessage> & Pick<FetchedMessage, "id">): FetchedMessage {
    const full = makeMessage(message);
    this.inbox.push(full);
    return full;
  }

  listCalls: { since?: Date }[] = [];

  async listRecent(_signal: AbortSignal, opts: { since?: Date } = {}) {
    this.listCalls.push(opts);
    if (this.listError) throw this.listError;
    return this.inbox.map((m) => m.id);
  }

  async fetch(id: string) {
    this.fetches.push(id);
    if (this.failingFetches.has(id)) throw new Error(`fetch failed for ${id}`);
    const found = this.inbox.find((m) => m.id === id);
    if (!found) throw new Error(`no message ${id}`);
    return found;
  }

  async send(input: { to: string; message: OutboundMessage }) {
    this.sent.push(input);
    return { id: `sent-${++this.seq}` };
  }

  async reply(input: {
    to: string;
    owners: readonly string[];
    target: ReplyTarget;
    message: OutboundMessage;
  }) {
    this.sent.push(input);
    return { id: `sent-${++this.seq}` };
  }
}

export const OWNER = "owner@example.com";

export function makeMessage(
  overrides: Partial<FetchedMessage> & Pick<FetchedMessage, "id">,
): FetchedMessage {
  return {
    threadId: `thread-${overrides.id}`,
    receivedAt: new Date("2026-11-30T09:00:00Z"),
    from: `Owner <${OWNER}>`,
    auth: { spf: "pass", dkim: "pass", dmarc: "pass" },
    subject: "Fwd: Your receipt",
    text: "Receipt attached.",
    attachments: [],
    ...overrides,
  };
}

export class FakeClock implements Clock {
  constructor(private current: Date) {}
  now() {
    return new Date(this.current);
  }
  set(iso: string) {
    this.current = new Date(iso);
  }
}
