import { GeneralSettings } from "@/components/settings/GeneralSettings";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { requireOwnerPage } from "@/lib/auth/requireOwner";
import { readOwnerSettings } from "@/lib/config/ownerConfig";

export default async function GeneralPage() {
  await requireOwnerPage();
  return (
    <SettingsSection id="general">
      <GeneralSettings settings={await readOwnerSettings()} />
    </SettingsSection>
  );
}
