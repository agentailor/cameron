import { AddConnection } from "@/components/connections/AddConnection";
import { oauthCallbackUrl, readAppUrl } from "@/lib/config/app-url";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";

export default async function AddConnectionPage() {
  await requireOwnerPage();
  const appUrl = readAppUrl();
  return (
    <AddConnection
      callbackUrl={"url" in appUrl ? oauthCallbackUrl() : null}
      callbackProblem={"problem" in appUrl ? appUrl.problem : undefined}
    />
  );
}
