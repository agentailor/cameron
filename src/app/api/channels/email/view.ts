import { apiKey } from "@/lib/channels/emailSettings";
import { RESEND_API_KEY_ENV, type ChannelSetting } from "@/types/channels";

/** The settings as the API sends them: never the key, only whether its variable is set. */
export function toEmailSettingsView(setting: ChannelSetting) {
  return {
    enabled: setting.enabled,
    enabledAt: setting.enabledAt?.toISOString() ?? null,
    ownerAddresses: setting.ownerAddresses,
    channelAddress: setting.channelAddress,
    notifyNeedsYou: setting.notifyNeedsYou,
    notifyFailed: setting.notifyFailed,
    includeFigures: setting.includeFigures,
    redactLinks: setting.redactLinks,
    redactEmails: setting.redactEmails,
    apiKeyEnv: RESEND_API_KEY_ENV,
    apiKeySet: apiKey() !== null,
  };
}
