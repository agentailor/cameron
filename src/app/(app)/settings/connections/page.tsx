import { CallbackUrl } from "@/components/connections/CallbackUrl";
import { ConnectionsView } from "@/components/connections/ConnectionsView";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { oauthCallbackUrl, readAppUrl } from "@/lib/config/app-url";
import { requireOwnerPage } from "@/lib/auth/requireOwner";
import { ALLOW_STDIO_ENV, stdioAllowed } from "@/lib/config/hostedFeatures";

// The callback URL is read from the server's environment per request, not baked in at build.
export const dynamic = "force-dynamic";

export default async function ConnectionsPage() {
  await requireOwnerPage();
  const appUrl = readAppUrl();
  const callbackUrl = "url" in appUrl ? oauthCallbackUrl() : null;
  return (
    <SettingsSection id="connections">
      <div className="space-y-1.5">
        <p className="text-muted-foreground text-xs">
          OAuth callback URL, for servers that need an OAuth client you create yourself:
        </p>
        <CallbackUrl url={callbackUrl} problem={"problem" in appUrl ? appUrl.problem : undefined} />
      </div>

      {!stdioAllowed(process.env) && (
        <p className="text-muted-foreground border-border rounded-md border px-3 py-2 text-xs leading-relaxed">
          Stdio servers are off on this install: a stdio server is a program Cameron starts with its
          own access to your data. Saved ones stay listed but aren&apos;t started. To allow them,
          set <code className="font-mono">{ALLOW_STDIO_ENV}=true</code> and restart.
        </p>
      )}

      <ConnectionsView callbackUrl={callbackUrl} />
    </SettingsSection>
  );
}
