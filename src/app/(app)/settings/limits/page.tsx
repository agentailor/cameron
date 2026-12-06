import { SettingsSection } from "@/components/settings/SettingsSection";
import { TaskLimitsSection } from "@/components/settings/TaskLimitsSection";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

export default async function LimitsPage() {
  await requireOwnerPage();
  return (
    <SettingsSection id="limits">
      <TaskLimitsSection />
    </SettingsSection>
  );
}
