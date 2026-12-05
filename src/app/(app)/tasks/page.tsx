import { TasksView } from "@/components/tasks/TasksView";
import { PageBar, PageBody } from "@/components/ui/panel";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

export const metadata = { title: "Tasks · Cameron AI" };

export default async function TasksPage() {
  await requireOwnerPage();
  return (
    <div className="h-full overflow-y-auto">
      <PageBar
        title="Tasks"
        meta="Work Cameron does on a schedule while you're away · off until you turn it on · the same approval gate as chat"
      />
      <PageBody>
        <TasksView />
      </PageBody>
    </div>
  );
}
