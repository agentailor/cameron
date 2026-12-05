import { redirect } from "next/navigation";
import * as threadRepo from "@/lib/repositories/threadRepository";
import * as taskRepo from "@/lib/repositories/taskRepository";
import { runHref } from "@/components/tasks/runNotice";
import { ThreadPage } from "./ThreadPage";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";

/** A task run's thread is shown as its run (docs/TASKS.md); every other thread is a chat. */
export default async function Page({ params }: { params: Promise<{ threadId: string }> }) {
  await requireOwnerPage();
  const { threadId } = await params;
  const thread = await threadRepo.getById(threadId);
  if (thread?.kind === "task") {
    const run = await taskRepo.findRunByThread(threadId);
    redirect(run ? runHref(run.id) : "/tasks");
  }
  return <ThreadPage />;
}
