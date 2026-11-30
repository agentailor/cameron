import { createChannel, type Channel } from "@agentailor/agent-channels";
import { createResendAdapter } from "@agentailor/agent-channels/resend";
import { apiKey } from "@/lib/channels/emailSettings";
import type { ChannelSetting } from "@/types/channels";

/**
 * The email channel for these settings, or null when it can't be built (no key, no inbox). A new
 * email goes to the owner's first address; a reply in a thread may reach any of them.
 */
export function emailChannel(setting: ChannelSetting): Channel | null {
  const key = apiKey();
  if (!key || !setting.channelAddress) return null;
  const adapter = createResendAdapter({ apiKey: key, inbox: setting.channelAddress });
  return createChannel({ adapter, owner: () => setting.ownerAddresses });
}
