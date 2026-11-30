import { normalizeOwners } from "./address";
import type { ChannelAdapter, ChannelCapabilities, OutboundMessage, ReplyTarget } from "./types";

type MaybePromise<T> = T | Promise<T>;

/**
 * The owner's addresses, read on every use so a settings change applies at once. One address or
 * several; the first is where the channel writes.
 */
export type OwnerSource = () => MaybePromise<string | readonly string[] | null | undefined>;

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

export async function resolveOwners(owner: OwnerSource): Promise<string[] | null> {
  return normalizeOwners(await owner());
}

/** The address the channel writes to: the first configured one. */
export async function resolveOwner(owner: OwnerSource): Promise<string | null> {
  return (await resolveOwners(owner))?.[0] ?? null;
}

export function createChannel(opts: { adapter: ChannelAdapter; owner: OwnerSource }): Channel {
  const { adapter } = opts;

  /** All the owner's addresses; the first is where a new message goes. */
  async function recipients(): Promise<string[]> {
    if (!adapter.capabilities.send) {
      throw new ChannelError("unsupported", `The ${adapter.name} channel can't send.`);
    }
    const owners = await resolveOwners(opts.owner);
    if (!owners) {
      throw new ChannelError("not_configured", `No owner address is set for ${adapter.name}.`);
    }
    return owners;
  }

  return {
    name: adapter.name,
    capabilities: adapter.capabilities,
    async send(message) {
      const [to] = await recipients();
      return adapter.send({ to, message });
    },
    async reply(target, message) {
      const owners = await recipients();
      return adapter.reply({ to: owners[0], owners, target, message });
    },
  };
}
