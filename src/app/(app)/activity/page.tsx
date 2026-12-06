import { ActivityView } from "@/components/activity/ActivityView";
import { PageBar, PageBody } from "@/components/ui/panel";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

export const metadata = { title: "Activity · Cameron AI" };

export default async function ActivityPage() {
  await requireOwnerPage();
  return (
    <div className="h-full overflow-y-auto">
      <PageBar
        title="Activity"
        meta="Everything Cameron did, wherever it started: a chat, a task, or an email. Undo is here too."
      />
      <PageBody>
        <ActivityView />
      </PageBody>
    </div>
  );
}
