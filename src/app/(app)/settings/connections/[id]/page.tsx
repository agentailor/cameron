import { ServerDetail } from "@/components/connections/ServerDetail";
import { oauthCallbackUrl, readAppUrl } from "@/lib/config/app-url";
import { requireOwnerPage } from "@/lib/auth/requireOwner";
import { stdioAllowed } from "@/lib/config/hostedFeatures";

export const dynamic = "force-dynamic";

export default async function ConnectionPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOwnerPage();
  const { id } = await params;
  const appUrl = readAppUrl();
  return (
    <ServerDetail
      id={id}
      callbackUrl={"url" in appUrl ? oauthCallbackUrl() : null}
      stdioAllowed={stdioAllowed(process.env)}
    />
  );
}
