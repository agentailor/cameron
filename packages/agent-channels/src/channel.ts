import { normalizeOwner } from "./address";
import type { ChannelAdapter, ChannelCapabilities, OutboundMessage, ReplyTarget } from "./types";

type MaybePromise<T> = T | Promise<T>;

/** The owner's address, read on every use so a settings change applies at once. */
export type OwnerSource = () => MaybePromise<string | null | undefined>;

export type ChannelErrorCode = "not_configured" | "unsupported";

export class ChannelError extends Error {
  constructor(
    readonly code: ChannelErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ChannelError";
  }
}

/** The app's way to write to the owner. There is no recipient parameter, by design. */
export interface Channel {
  name: string;
  capabilities: ChannelCapabilities;
  send(message: OutboundMessage): Promise<{ id: string }>;
  reply(target: ReplyTarget, message: OutboundMessage): Promise<{ id: string }>;
}

export async function resolveOwner(owner: OwnerSource): Promise<string | null> {
  return normalizeOwner(await owner());
}

export function createChannel(opts: { adapter: ChannelAdapter; owner: OwnerSource }): Channel {
  const { adapter } = opts;

  async function recipient(): Promise<string> {
    if (!adapter.capabilities.send) {
      throw new ChannelError("unsupported", `The ${adapter.name} channel can't send.`);
    }
    const to = await resolveOwner(opts.owner);
    if (!to) {
      throw new ChannelError("not_configured", `No owner address is set for ${adapter.name}.`);
    }
    return to;
  }

  return {
    name: adapter.name,
    capabilities: adapter.capabilities,
    async send(message) {
      return adapter.send({ to: await recipient(), message });
    },
    async reply(target, message) {
      return adapter.reply({ to: await recipient(), target, message });
    },
  };
}
