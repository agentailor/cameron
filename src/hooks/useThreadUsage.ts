import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchThreadUsage } from "@/services/chatService";

/** A chat's tokens and cost, read again each time a run on it ends. */
export function useThreadUsage(threadId: string | null, busy: boolean) {
  const { data, refetch } = useQuery({
    queryKey: ["thread-usage", threadId],
    queryFn: () => fetchThreadUsage(threadId!),
    enabled: threadId !== null,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (threadId && !busy) void refetch();
  }, [threadId, busy, refetch]);
  return data ?? undefined;
}
