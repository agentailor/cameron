"use client";

import dynamic from "next/dynamic";
import { useParams } from "next/navigation";

// Client-only, like the thread: the message and tool components it reuses render in the browser.
const RunView = dynamic(() => import("@/components/tasks/RunView").then((m) => m.RunView), {
  ssr: false,
});

export default function RunPage() {
  const { id } = useParams<{ id: string }>();
  return <RunView runId={id} />;
}
