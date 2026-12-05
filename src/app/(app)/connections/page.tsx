import { CallbackUrl } from "@/components/connections/CallbackUrl";
import { ConnectionsView } from "@/components/connections/ConnectionsView";
import { oauthCallbackUrl, readAppUrl } from "@/lib/config/app-url";
import { requireOwnerPage } from "@/lib/auth/requireOwner";
import { ALLOW_STDIO_ENV, stdioAllowed } from "@/lib/config/hostedFeatures";

export const metadata = { title: "Connections · Cameron AI" };

// The callback URL is read from the server's environment per request, not baked in at build.
export const dynamic = "force-dynamic";

export default async function ConnectionsPage() {
  await requireOwnerPage();
  const appUrl = readAppUrl();
  const callbackUrl = "url" in appUrl ? oauthCallbackUrl() : null;
  return (
    <div className="bg-muted/40 h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-6 py-12">
        <h1 className="text-foreground text-2xl font-semibold">Connections</h1>
        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
          Connect MCP servers to give Cameron more tools. Cameron asks before running any of them,
          but only connect servers you trust. Changes apply from Cameron&apos;s next message.
        </p>

        <div className="mt-4 space-y-1.5">
          <p className="text-muted-foreground text-xs">
            OAuth callback URL, for servers that need an OAuth client you create yourself:
          </p>
          <CallbackUrl
            url={callbackUrl}
            problem={"problem" in appUrl ? appUrl.problem : undefined}
          />
        </div>

        {!stdioAllowed(process.env) && (
          <p className="text-muted-foreground border-border mt-4 rounded-md border px-3 py-2 text-xs leading-relaxed">
            Stdio servers are off on this install: a stdio server is a program Cameron starts with
            its own access to your data. Saved ones stay listed but aren&apos;t started. To allow
            them, set <code className="font-mono">{ALLOW_STDIO_ENV}=true</code> and restart.
          </p>
        )}

        <ConnectionsView callbackUrl={callbackUrl} />
      </div>
    </div>
  );
}
