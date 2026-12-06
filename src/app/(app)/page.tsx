"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Thread } from "@/components/Thread";
import { Home } from "@/components/home/Home";
import { starterFromSearch, withoutStarter } from "@/lib/chat/starter";

// Home until the first message; then the same Thread shows the new chat (no remount).
export default function HomePage() {
  // A link's starter (`/?starter=new-task`) fills the message box once, then leaves the address.
  // Nothing is sent: no thread exists until the owner sends the first message.
  const params = useSearchParams();
  const [starter] = useState(() => starterFromSearch(params.toString()) ?? undefined);
  useEffect(() => {
    const { pathname, search, hash } = window.location;
    if (starterFromSearch(search) === null) return;
    window.history.replaceState(window.history.state, "", withoutStarter(pathname, search, hash));
  }, []);

  return <Thread threadId={null} renderEmpty={(props) => <Home {...props} starter={starter} />} />;
}
