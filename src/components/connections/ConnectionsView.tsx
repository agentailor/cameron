"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Check, Loader2, Plus } from "lucide-react";
import { useMCPServers } from "@/hooks/useMCPServers";
import { primaryButton } from "@/components/ui/formStyles";
import { monoLabel } from "@/components/ui/panel";
import { DeveloperDetails } from "./DeveloperDetails";
import { ServerTile } from "./ServerTile";
import { ADD_CONNECTION_HREF } from "./serverView";

/**
 * The Connections page: every server as a card in a grid, a card to add one, and the developer
 * details folded underneath. Nothing connects on load: icons and titles are what Cameron saved
 * when it last connected.
 */
export function ConnectionsView({
  callbackUrl,
  callbackProblem,
  stdioAllowed,
}: {
  callbackUrl: string | null;
  callbackProblem?: string;
  stdioAllowed: boolean;
}) {
  const { servers, isLoading, loadError, setEnabled, refresh } = useMCPServers();
  const added = useSearchParams()?.get("added");

  return (
    <div className="flex flex-col gap-9">
      {added && (
        <div className="border-term-green/40 bg-term-green/10 flex items-center gap-2 rounded-md border px-3 py-2">
          <Check className="text-term-green h-4 w-4 shrink-0" />
          <p className="text-foreground m-0 text-sm">
            Added {added}. Open {added === "1 server" ? "it" : "each one"} to check it connects.
          </p>
        </div>
      )}

      <section className="flex flex-col gap-3.5">
        <div className="flex min-h-9 items-center justify-between gap-3">
          <h2 className={`text-muted-foreground m-0 ${monoLabel}`}>
            Connected{servers?.length ? ` · ${servers.length}` : ""}
          </h2>
          {!!servers?.length && (
            <Link href={ADD_CONNECTION_HREF} className={primaryButton}>
              <Plus className="h-3.5 w-3.5" />
              Add connection
            </Link>
          )}
        </div>

        {isLoading ? (
          <p className="text-muted-foreground inline-flex items-center gap-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading…
          </p>
        ) : loadError ? (
          <p className="text-destructive text-sm">Couldn&apos;t load connections: {loadError}</p>
        ) : (
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3.5 p-0">
            {servers?.map((server) => (
              <ServerTile
                key={server.id}
                server={server}
                stdioAllowed={stdioAllowed}
                onToggle={(enabled) => setEnabled(server.id, enabled)}
                onChecked={refresh}
              />
            ))}
            <li className="flex">
              <Link
                href={ADD_CONNECTION_HREF}
                className="border-border text-muted-foreground hover:text-foreground hover:border-foreground/30 flex min-h-[220px] flex-1 flex-col items-center justify-center gap-2.5 rounded-2xl border-[1.5px] border-dashed p-6 text-center text-sm transition-colors"
              >
                <span className="bg-surface-warm text-foreground flex h-11 w-11 items-center justify-center rounded-full">
                  <Plus className="h-[18px] w-[18px]" />
                </span>
                <span className="text-foreground font-medium">
                  {servers?.length ? "Add a connection" : "Add your first connection"}
                </span>
                <span className="text-xs">Paste a config from a server&apos;s README</span>
              </Link>
            </li>
          </ul>
        )}
      </section>

      <DeveloperDetails
        callbackUrl={callbackUrl}
        callbackProblem={callbackProblem}
        stdioAllowed={stdioAllowed}
      />
    </div>
  );
}
