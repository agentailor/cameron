"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef } from "react";
import { ChevronLeft } from "lucide-react";
import { useMCPServers } from "@/hooks/useMCPServers";
import { monoLabel } from "@/components/ui/panel";
import { CallbackUrl } from "./CallbackUrl";
import { ServerForm } from "./ServerForm";
import { serverHref } from "./serverView";

/**
 * Adding a server: the same form and JSON paste as before, on its own page. One server added
 * opens its page (where its tools and sign-in are); a pasted batch returns to the grid. The OAuth
 * callback URL is always shown above the form, since a client must be registered with it first.
 */
export function AddConnection({
  callbackUrl,
  callbackProblem,
}: {
  callbackUrl: string | null;
  callbackProblem?: string;
}) {
  const router = useRouter();
  const { servers, create } = useMCPServers();
  const names = servers?.map((s) => s.name) ?? [];
  const lastAddedId = useRef<string | null>(null);

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-4">
        <Link
          href="/settings/connections"
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-0.5 self-start text-[13px]"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Connections
        </Link>
        <header>
          <h1 className="text-foreground m-0 text-[22px] leading-tight font-semibold tracking-[-0.01em]">
            Add a connection
          </h1>
          <p className="text-muted-foreground mt-1.5 mb-0 max-w-prose text-[13px] leading-relaxed">
            Any MCP server works. The quickest way is to paste the config from its README. Only
            connect servers you trust: Cameron asks before running their tools, but they see what it
            sends them.
          </p>
        </header>
      </div>

      <section className="flex flex-col gap-2">
        <h2 className={`text-muted-foreground m-0 ${monoLabel}`}>OAuth callback URL</h2>
        <p className="text-muted-foreground m-0 max-w-prose text-xs leading-relaxed">
          If the server needs an OAuth client you create yourself, register this URL as its redirect
          URI first.
        </p>
        <div className="max-w-2xl">
          <CallbackUrl url={callbackUrl} problem={callbackProblem} />
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className={`text-muted-foreground m-0 ${monoLabel}`}>Your own server</h2>
        <div className="border-border bg-card rounded-2xl border p-5">
          <ServerForm
            existingNames={names}
            submitLabel="Add connection"
            callbackUrl={callbackUrl}
            onSave={async (input) => {
              const created = await create(input);
              lastAddedId.current = created.id;
            }}
            onSaved={() => {
              router.push(
                lastAddedId.current ? serverHref(lastAddedId.current) : "/settings/connections",
              );
            }}
            onBatchDone={(count) =>
              router.push(
                `/settings/connections?added=${encodeURIComponent(
                  `${count} server${count === 1 ? "" : "s"}`,
                )}`,
              )
            }
            onCancel={() => router.push("/settings/connections")}
          />
        </div>
      </section>
    </div>
  );
}
