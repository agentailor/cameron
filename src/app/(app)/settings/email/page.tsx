import { EmailSettingsView } from "@/components/email/EmailSettingsView";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

export default async function EmailPage() {
  await requireOwnerPage();
  return (
    <SettingsSection id="email">
      <EmailSettingsView />
    </SettingsSection>
  );
}
