/** What the owner set for one channel (v9: `email`). */
export interface ChannelSetting {
  channel: string;
  enabled: boolean;
  /** When it was last turned on; mail received before it is never read. */
  enabledAt: Date | null;
  /** The owner's address: the only one Cameron reads from or writes to. */
  ownerAddress: string | null;
  /** Cameron's own address on the channel (for email, the Resend inbox). */
  channelAddress: string | null;
  notifyNeedsYou: boolean;
  notifyFailed: boolean;
  /** Off: alerts carry a headline and a link. On: also the figures. */
  includeFigures: boolean;
  /** The outbox has emailed about every run whose status changed up to here. */
  notifiedThrough: Date | null;
}

export type ChannelSettingsInput = Omit<
  ChannelSetting,
  "channel" | "enabled" | "enabledAt" | "notifiedThrough"
>;

export const EMAIL_CHANNEL = "email";
/** The variable the Resend adapter reads. Named on the page, never read for display. */
export const RESEND_API_KEY_ENV = "RESEND_API_KEY";
