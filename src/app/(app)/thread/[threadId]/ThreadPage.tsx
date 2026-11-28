"use client";

import { Thread } from "@/components/Thread";
import { useActiveThreadId } from "@/hooks/useActiveThreadId";

export function ThreadPage() {
  const threadId = useActiveThreadId();

  return <Thread threadId={threadId} />;
}
