import { TasksView } from "@/components/tasks/TasksView";
import Link from "next/link";
import { PageBar, PageBody } from "@/components/ui/panel";
import { primaryButton } from "@/components/ui/formStyles";
import { NEW_TASK_HREF } from "@/lib/chat/starter";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

export const metadata = { title: "Automated tasks · Cameron AI" };

export default async function TasksPage() {
  await requireOwnerPage();
  return (
    <div className="h-full overflow-y-auto">
      <PageBar
        title="Automated tasks"
        meta="Work Cameron does on a schedule while you're away · off until you turn it on · the same approval gate as chat"
        action={
          <Link href={NEW_TASK_HREF} className={primaryButton}>
            New task in a chat
          </Link>
        }
      />
      <PageBody>
        <TasksView />
      </PageBody>
    </div>
  );
}
