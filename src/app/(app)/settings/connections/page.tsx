import { Suspense } from "react";
import { ConnectionsView } from "@/components/connections/ConnectionsView";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { oauthCallbackUrl, readAppUrl } from "@/lib/config/app-url";
import { requireOwnerPage } from "@/lib/auth/requireOwner";
import { stdioAllowed } from "@/lib/config/hostedFeatures";

// The callback URL is read from the server's environment per request, not baked in at build.
export const dynamic = "force-dynamic";

export default async function ConnectionsPage() {
  await requireOwnerPage();
  const appUrl = readAppUrl();
  return (
    <SettingsSection id="connections">
      <Suspense fallback={null}>
        <ConnectionsView
          callbackUrl={"url" in appUrl ? oauthCallbackUrl() : null}
          callbackProblem={"problem" in appUrl ? appUrl.problem : undefined}
          stdioAllowed={stdioAllowed(process.env)}
        />
      </Suspense>
    </SettingsSection>
  );
}
