import { createContext, useContext } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useModelSettings } from "@/hooks/useModelSettings";
import { fetchThreadModel, saveThreadModel } from "@/services/chatService";
import type { ModelRef } from "@/types/model";

export const threadModelKey = (threadId: string | null) => ["thread-model", threadId];

/** The chat on screen, provided by `Thread`. Before its first message a choice has no chat yet. */
export interface ChatModelScope {
  threadId: string | null;
  /** Picked on the new-chat screen, saved with the chat when it is created. */
  pending: ModelRef | null;
  setPending: (model: ModelRef | null) => void;
}

export const ChatModelContext = createContext<ChatModelScope>({
  threadId: null,
  pending: null,
  setPending: () => {},
});

/** The model of the chat on screen: its own, else the default. */
export function useChatModel() {
  const { threadId, pending, setPending } = useContext(ChatModelContext);
  const queryClient = useQueryClient();
  const { settings, save } = useModelSettings();
  const { data: saved, isSuccess } = useQuery({
    queryKey: threadModelKey(threadId),
    queryFn: () => fetchThreadModel(threadId!),
    enabled: threadId !== null,
    refetchOnWindowFocus: false,
  });
  const own = threadId === null ? pending : (saved ?? null);
  const fallback: ModelRef | null =
    settings?.configured && settings.provider && settings.model
      ? { provider: settings.provider, model: settings.model }
      : null;

  const setOwn = async (model: ModelRef | null) => {
    if (threadId === null) return setPending(model);
    const stored = await saveThreadModel(threadId, model);
    queryClient.setQueryData(threadModelKey(threadId), stored);
  };

  return {
    /** False until the chat's own model is known, so the default isn't shown in its place. */
    ready: settings !== undefined && (threadId === null || isSuccess),
    settings,
    own,
    fallback,
    current: own ?? fallback,
    setForChat: setOwn,
    /** For every chat that follows the default, this one included from now on. */
    setDefault: async (model: ModelRef) => {
      await save({ ...model, baseUrl: settings?.baseUrl ?? null });
      await setOwn(null);
    },
  };
}
