"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ChevronLeft, ExternalLink, Link2, Loader2, Pencil } from "lucide-react";
import { useMCPServers } from "@/hooks/useMCPServers";
import { decisionButton } from "@/components/ui/approvalCard";
import { monoLabel, Status } from "@/components/ui/panel";
import { inputFromServer, type MCPServerView } from "@/services/mcpService";
import { OAuthStatus } from "@/lib/mcp/oauth-status";
import { CallbackUrl } from "./CallbackUrl";
import { ServerForm } from "./ServerForm";
import { ServerIcon } from "./ServerIcon";
import { ServerSwitch } from "./ServerSwitch";
import { ServerTools } from "./ServerTools";
import { aboutOf, addressOf, displayNameOf, needsOwner, stateLabel, stateOf } from "./serverView";
import { secondaryButton } from "./styles";
import { useServerActions } from "./useServerActions";

const sectionLabel = `text-muted-foreground m-0 ${monoLabel}`;
const row = "border-border flex flex-wrap items-center gap-x-4 gap-y-2 border-t py-3.5 text-sm";
const rowLabel = "text-muted-foreground w-36 shrink-0";

/** One server's own page: what it is, its tools, what Cameron removes from it, sign-in and setup. */
export function ServerDetail({
  id,
  callbackUrl,
  stdioAllowed,
}: {
  id: string;
  callbackUrl: string | null;
  stdioAllowed: boolean;
}) {
  const { servers, isLoading, loadError, ...actions } = useMCPServers();
  const server = servers?.find((s) => s.id === id);

  if (isLoading) {
    return (
      <p className="text-muted-foreground inline-flex items-center gap-2 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading…
      </p>
    );
  }
  if (loadError)
    return <p className="text-destructive text-sm">Couldn&apos;t load it: {loadError}</p>;
  if (!server) {
    return (
      <div className="flex flex-col gap-3">
        <BackLink />
        <p className="text-muted-foreground text-sm">
          This connection doesn&apos;t exist any more.
        </p>
      </div>
    );
  }
  return (
    <Loaded
      server={server}
      otherNames={(servers ?? []).filter((s) => s.id !== id).map((s) => s.name)}
      callbackUrl={callbackUrl}
      stdioAllowed={stdioAllowed}
      actions={actions}
    />
  );
}

const BackLink = () => (
  <Link
    href="/settings/connections"
    className="text-muted-foreground hover:text-foreground inline-flex items-center gap-0.5 self-start text-[13px]"
  >
    <ChevronLeft className="h-3.5 w-3.5" />
    Connections
  </Link>
);

function Loaded({
  server,
  otherNames,
  callbackUrl,
  stdioAllowed,
  actions,
}: {
  server: MCPServerView;
  otherNames: string[];
  callbackUrl: string | null;
  stdioAllowed: boolean;
  actions: Omit<ReturnType<typeof useMCPServers>, "servers" | "isLoading" | "loadError">;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const { signIn, signingIn, toggle, error, setError } = useServerActions(server, {
    onToggle: (enabled) => actions.setEnabled(server.id, enabled),
    onChecked: actions.refresh,
  });

  const name = displayNameOf(server);
  const state = stateOf(server, stdioAllowed);
  const waiting = needsOwner(state);
  const about = aboutOf(server);
  const input = inputFromServer(server);
  const secrets = Object.keys(server.type === "stdio" ? input.env : input.headers).length;

  const remove = async () => {
    setRemoving(true);
    setError(null);
    try {
      await actions.remove(server.id);
      router.push("/settings/connections");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't remove it");
      setRemoving(false);
    }
  };

  const signedIn = server.type === "http" && server.oauthStatus === OAuthStatus.CONNECTED;
  const disconnect = async () => {
    setDisconnecting(true);
    setError(null);
    try {
      await actions.signOut(server.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't disconnect it");
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <div className="flex flex-col gap-9">
      <div className="flex flex-col gap-5">
        <BackLink />
        <div className="flex flex-wrap items-center gap-5">
          <ServerIcon
            iconUrl={server.iconUrl}
            label={name}
            size={64}
            muted={state === "off" || state === "blocked"}
          />
          <div className="min-w-0 flex-1">
            <h1 className="text-foreground m-0 text-[22px] leading-tight font-semibold tracking-[-0.01em]">
              {name}
            </h1>
            <p className="text-muted-foreground mt-1 mb-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
              <span className="font-mono text-xs">
                {server.serverTitle ? `${server.name} · ` : ""}
                {addressOf(server)}
              </span>
              {server.websiteUrl && (
                <a
                  href={server.websiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-foreground inline-flex items-center gap-1"
                >
                  Website <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </p>
          </div>
          <label className="text-muted-foreground inline-flex items-center gap-2.5 text-[13px]">
            {server.enabled ? "On" : "Off"}
            <ServerSwitch on={server.enabled} label={name} onChange={toggle} size="md" />
          </label>
        </div>
        {about && (
          <p className="text-foreground/80 m-0 max-w-prose text-sm leading-relaxed">{about}</p>
        )}
        {waiting && (
          <div className="decision bg-decision flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3">
            <p className="text-decision-foreground m-0 flex-1 text-sm">
              {state === "sign_in_expired"
                ? "Your sign-in expired. Cameron can't use this server until you sign in again."
                : "Sign in so Cameron can use this server."}
            </p>
            <button type="button" onClick={signIn} disabled={signingIn} className={decisionButton}>
              {signingIn ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Link2 className="h-3.5 w-3.5" />
              )}
              {state === "sign_in_expired" ? "Sign in again" : "Sign in"}
            </button>
          </div>
        )}
        {error && <p className="text-destructive m-0 text-sm">{error}</p>}
      </div>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 className={sectionLabel}>Tools</h2>
          <span className="flex-1" />
          <Link
            href="/settings/capabilities"
            className="text-muted-foreground hover:text-foreground text-xs"
          >
            Always allow in chat →
          </Link>
        </div>
        <p className="text-muted-foreground m-0 text-[13px]">
          Cameron asks before running any of them. Listing them connects to the server.
        </p>
        <ServerTools serverId={server.id} enabled={server.enabled} />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className={sectionLabel}>Privacy</h2>
        <p className="m-0 text-sm">Before Cameron reads what this server returns, remove:</p>
        <div className="flex flex-wrap gap-2.5">
          {(
            [
              ["redactLinks", "Links", "Signed download links, tracking URLs"],
              ["redactEmails", "Email addresses", "Yours and anyone else's"],
            ] as const
          ).map(([key, label, hint]) => (
            <label
              key={key}
              className="border-border bg-card hover:border-foreground/25 flex min-w-[220px] flex-1 cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-3"
            >
              <input
                type="checkbox"
                checked={server[key]}
                onChange={(e) => actions.setRedaction(server.id, { [key]: e.target.checked })}
              />
              <span className="flex flex-col">
                <span className="text-sm font-medium">{label}</span>
                <span className="text-muted-foreground text-xs">{hint}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className="flex flex-col">
        <h2 className={`${sectionLabel} mb-2.5`}>Sign-in and setup</h2>
        {server.type === "http" && (
          <div className={row}>
            <span className={rowLabel}>Sign-in</span>
            <span className="flex-1">
              <Status tone={waiting ? "waiting" : state === "ready" ? "ok" : "idle"}>
                {server.oauthStatus === OAuthStatus.NOT_REQUIRED || !server.oauthStatus
                  ? "Not needed"
                  : stateLabel(state, server)}
              </Status>
              {server.oauthClient && (
                <span className="text-muted-foreground ml-2 text-xs">your own OAuth client</span>
              )}
            </span>
            {server.oauthStatus === OAuthStatus.CONNECTED && (
              <button
                type="button"
                onClick={signIn}
                disabled={signingIn}
                className={`${secondaryButton} px-2.5 py-1 text-xs`}
              >
                Sign in again
              </button>
            )}
          </div>
        )}
        {server.type === "http" && server.oauthClient && (
          <div className={row}>
            <span className={rowLabel}>Callback URL</span>
            <div className="min-w-[240px] flex-1">
              <CallbackUrl url={callbackUrl} />
            </div>
          </div>
        )}
        <div className={row}>
          <span className={rowLabel}>Transport</span>
          <span className="flex-1 font-mono text-xs">
            {server.type === "http" ? "http" : "stdio (a program on this machine)"}
            {secrets
              ? ` · ${secrets} ${server.type === "http" ? "header" : "env var"}${secrets === 1 ? "" : "s"}`
              : ""}
          </span>
        </div>
        <div className={`${row} ${editing ? "" : "border-b"}`}>
          <span className={rowLabel}>Configuration</span>
          <span className="text-muted-foreground flex-1 text-[13px]">
            Name, address,{" "}
            {server.type === "http" ? "headers, OAuth client" : "arguments, environment"}. Form or
            JSON.
          </span>
          {!editing && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className={`${secondaryButton} px-2.5 py-1 text-xs`}
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit
            </button>
          )}
        </div>
        {editing && (
          <div className="border-border bg-card mb-2 rounded-xl border p-4">
            <ServerForm
              initial={input}
              existingNames={otherNames}
              submitLabel="Save changes"
              callbackUrl={callbackUrl}
              onSave={async (next) => {
                await actions.update(server.id, next);
                setEditing(false);
              }}
              onCancel={() => setEditing(false)}
            />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 pt-5 text-sm">
          {confirmRemove ? (
            <>
              <p className="text-foreground m-0 flex-1">
                Remove <span className="font-medium">{name}</span>? Cameron loses its tools from
                your next message.
              </p>
              <button
                type="button"
                onClick={() => setConfirmRemove(false)}
                disabled={removing}
                className={`${secondaryButton} px-2.5 py-1 text-xs`}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={remove}
                disabled={removing}
                className="bg-destructive inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs text-white transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                {removing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Remove
              </button>
            </>
          ) : (
            <>
              <span className="text-muted-foreground flex-1 text-[13px]">
                {signedIn
                  ? "Disconnect signs Cameron out and keeps the connection; Remove deletes it."
                  : "Remove this connection. Cameron loses its tools from your next message."}
              </span>
              {signedIn && (
                <button
                  type="button"
                  onClick={disconnect}
                  disabled={disconnecting}
                  className={`${secondaryButton} px-2.5 py-1 text-xs`}
                >
                  {disconnecting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Disconnect
                </button>
              )}
              <button
                type="button"
                onClick={() => setConfirmRemove(true)}
                className="border-destructive/30 text-destructive hover:bg-destructive/5 inline-flex cursor-pointer items-center rounded-md border px-2.5 py-1 text-xs transition-colors"
              >
                Remove connection
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
