"use client";

import Link from "next/link";
import { ChevronRight, Link2, Loader2 } from "lucide-react";
import { Status, type StatusTone } from "@/components/ui/panel";
import { decisionButton } from "@/components/ui/approvalCard";
import type { MCPServerView } from "@/services/mcpService";
import { ServerIcon } from "./ServerIcon";
import { ServerSwitch } from "./ServerSwitch";
import {
  aboutOf,
  addressOf,
  displayNameOf,
  needsOwner,
  serverHref,
  stateLabel,
  stateOf,
  type ServerState,
} from "./serverView";
import { useServerActions } from "./useServerActions";

const TONE: Record<ServerState, StatusTone> = {
  ready: "ok",
  needs_sign_in: "waiting",
  sign_in_expired: "waiting",
  off: "idle",
  blocked: "idle",
};

/** One server in the Connections grid. A server waiting on a sign-in is a decision tile (amber). */
export function ServerTile({
  server,
  stdioAllowed,
  onToggle,
  onChecked,
}: {
  server: MCPServerView;
  stdioAllowed: boolean;
  onToggle: (enabled: boolean) => Promise<unknown>;
  onChecked: () => void;
}) {
  const { signIn, signingIn, toggle, error } = useServerActions(server, { onToggle, onChecked });
  const state = stateOf(server, stdioAllowed);
  const waiting = needsOwner(state);
  const name = displayNameOf(server);
  const about = aboutOf(server);
  const dim = state === "off" || state === "blocked";
  const href = serverHref(server.id);

  return (
    <li
      className={`flex flex-col gap-3.5 rounded-2xl border p-[18px] transition-shadow ${
        waiting
          ? "decision bg-decision border-transparent"
          : "border-border bg-card hover:shadow-[0_8px_24px_-14px_rgba(60,40,10,0.25)]"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <ServerIcon iconUrl={server.iconUrl} label={name} size={44} muted={dim} />
        <ServerSwitch on={server.enabled} label={name} onChange={toggle} />
      </div>

      <div className="min-w-0">
        <h3 className="m-0 truncate text-[15px] font-semibold">
          <Link
            href={href}
            className={`hover:underline ${dim ? "text-muted-foreground" : "text-foreground"}`}
          >
            {name}
          </Link>
        </h3>
        <p
          className={`mt-0.5 truncate font-mono text-[11px] ${
            waiting ? "text-decision-foreground" : "text-muted-foreground"
          }`}
          title={addressOf(server)}
        >
          {server.serverTitle ? `${server.name} · ` : ""}
          {addressOf(server)}
        </p>
      </div>

      <p
        title={state === "ready" || state === "off" ? (about ?? undefined) : undefined}
        className={`m-0 line-clamp-2 min-h-[2lh] text-[13px] leading-snug ${
          waiting ? "text-decision-foreground" : "text-muted-foreground"
        }`}
      >
        {state === "sign_in_expired"
          ? "Your sign-in expired. Cameron can't use it until you sign in again."
          : state === "needs_sign_in"
            ? "Sign in so Cameron can use it."
            : state === "blocked"
              ? "A program on this machine. This install doesn't start stdio servers."
              : (about ?? "")}
      </p>

      {error && <p className="text-destructive m-0 text-xs">{error}</p>}

      <div
        className={`mt-auto flex items-center gap-2 border-t pt-3 ${
          waiting ? "border-decision-foreground/15" : "border-border"
        }`}
      >
        {waiting ? (
          <button type="button" onClick={signIn} disabled={signingIn} className={decisionButton}>
            {signingIn ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Link2 className="h-3.5 w-3.5" />
            )}
            {state === "sign_in_expired" ? "Sign in again" : "Sign in"}
          </button>
        ) : (
          <Status tone={TONE[state]}>{stateLabel(state, server)}</Status>
        )}
        <span className="flex-1" />
        <Link
          href={href}
          className={`inline-flex items-center gap-0.5 text-xs ${
            waiting
              ? "text-decision-foreground hover:text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
          aria-label={`Details for ${name}`}
        >
          Details
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </li>
  );
}
