import { MemoryList } from "@/components/memory/MemoryList";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

export default async function MemoryPage() {
  await requireOwnerPage();
  return (
    <SettingsSection id="memory">
      <MemoryList />
    </SettingsSection>
  );
}
