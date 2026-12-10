import type { GrantsView } from "@/types/task";

export const CHAT_GRANTS_QUERY_KEY = ["chat-grants"];

async function send<T>(init?: RequestInit): Promise<T> {
  const res = await fetch("/api/chat/grants", {
    ...init,
    headers: { "Content-Type": "application/json" },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? "Request failed");
  return body as T;
}

export const fetchChatGrants = () => send<GrantsView>();

/** As the grant editor expects: a refusal is a result, not a throw. */
export async function saveChatGrants(
  tools: string[],
): Promise<{ ok: true; value: GrantsView } | { ok: false; error: string }> {
  try {
    const value = await send<GrantsView>({ method: "PUT", body: JSON.stringify({ tools }) });
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
