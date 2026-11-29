"use client";
import { Thread } from "@/components/Thread";
import { Home } from "@/components/home/Home";

// Home until the first message; then the same Thread shows the new chat (no remount).
export default function HomePage() {
  return <Thread threadId={null} renderEmpty={(props) => <Home {...props} />} />;
}
