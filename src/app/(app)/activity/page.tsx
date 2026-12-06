import { ActivityView } from "@/components/activity/ActivityView";
import { PageBar, PageBody } from "@/components/ui/panel";
import { requireOwnerPage } from "@/lib/auth/requireOwner";
import { parseFilter } from "@/lib/activity/view";

export const metadata = { title: "Activity · Cameron AI" };

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOwnerPage();
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") params.set(key, value);
  }
  return (
    <div className="h-full overflow-y-auto">
      <PageBar
        title="Activity"
        meta="Everything Cameron did, wherever it started: a chat, a task, or an email. Undo is here too."
      />
      <PageBody>
        <ActivityView initial={parseFilter(params)} />
      </PageBody>
    </div>
  );
}
