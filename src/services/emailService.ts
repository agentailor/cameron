export interface EmailSettingsView {
  enabled: boolean;
  enabledAt: string | null;
  ownerAddress: string | null;
  channelAddress: string | null;
  notifyNeedsYou: boolean;
  notifyFailed: boolean;
  includeFigures: boolean;
  apiKeyEnv: string;
  apiKeySet: boolean;
}

export type EmailSettingsInput = Pick<
  EmailSettingsView,
  "ownerAddress" | "channelAddress" | "notifyNeedsYou" | "notifyFailed" | "includeFigures"
>;

export type EmailCheck =
  | { ok: true; inbox: { emailAddress: string; fromName: string | null } }
  | { ok: false; problem: string; message: string };

/** A refusal the page shows next to what caused it. */
export class EmailRequestError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}

async function send<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new EmailRequestError(body.message ?? body.error ?? "Request failed", body.field);
  return body as T;
}

export const EMAIL_QUERY_KEY = ["email-settings"];

export const fetchEmailSettings = () => send<EmailSettingsView>("/api/channels/email");

export const saveEmailSettings = (input: EmailSettingsInput) =>
  send<EmailSettingsView>("/api/channels/email", { method: "PUT", body: JSON.stringify(input) });

export const checkEmail = () => send<EmailCheck>("/api/channels/email/check", { method: "POST" });

export const setEmailEnabled = (enabled: boolean) =>
  send<EmailSettingsView>("/api/channels/email/enabled", {
    method: "PUT",
    body: JSON.stringify({ enabled }),
  });
