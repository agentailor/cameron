import { EmailSettingsView } from "@/components/email/EmailSettingsView";
import { PageBar, PageBody } from "@/components/ui/panel";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

export const metadata = { title: "Email · Cameron AI" };

export default async function EmailPage() {
  await requireOwnerPage();
  return (
    <div className="h-full overflow-y-auto">
      <PageBar
        title="Email"
        meta="Cameron's own address · it tells you when something needs you · email never approves anything"
      />
      <PageBody>
        <EmailSettingsView />
      </PageBody>
    </div>
  );
}
