import type { GrantsView } from "@/types/task";

export interface EmailSettingsView {
  enabled: boolean;
  enabledAt: string | null;
  ownerAddresses: string[];
  channelAddress: string | null;
  notifyNeedsYou: boolean;
  notifyFailed: boolean;
  includeFigures: boolean;
  redactLinks: boolean;
  redactEmails: boolean;
  apiKeyEnv: string;
  apiKeySet: boolean;
}

/** What the form saves. The addresses are the field's text; the server splits and checks them. */
export type EmailSettingsInput = Pick<
  EmailSettingsView,
  | "channelAddress"
  | "notifyNeedsYou"
  | "notifyFailed"
  | "includeFigures"
  | "redactLinks"
  | "redactEmails"
> & { ownerAddresses: string };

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

export type TestEmailResult = { ok: true; to: string } | { ok: false; message: string };

/** A 409 carries the reason in the body, so it is a result here, not a throw. */
export async function sendTestEmail(): Promise<TestEmailResult> {
  const res = await fetch("/api/channels/email/test", { method: "POST" });
  const body = await res.json().catch(() => ({}));
  if (res.ok || res.status === 409) return body as TestEmailResult;
  throw new EmailRequestError(body.error ?? "Request failed");
}

export const setEmailEnabled = (enabled: boolean) =>
  send<EmailSettingsView>("/api/channels/email/enabled", {
    method: "PUT",
    body: JSON.stringify({ enabled }),
  });

export const EMAIL_GRANTS_QUERY_KEY = ["email-grants"];

export const fetchEmailGrants = () => send<GrantsView>("/api/channels/email/grants");

/** As the grant editor expects: a refusal is a result, not a throw. */
export async function saveEmailGrants(
  tools: string[],
): Promise<{ ok: true; value: GrantsView } | { ok: false; error: string }> {
  try {
    const value = await send<GrantsView>("/api/channels/email/grants", {
      method: "PUT",
      body: JSON.stringify({ tools }),
    });
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
