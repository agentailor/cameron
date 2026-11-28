import { TasksView } from "@/components/tasks/TasksView";
import { PageBar, PageBody } from "@/components/ui/panel";

export const metadata = { title: "Tasks · Cameron AI" };

export default function TasksPage() {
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
