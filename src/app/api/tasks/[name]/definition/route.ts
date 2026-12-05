import { NextResponse } from "next/server";
import * as ownTaskRepo from "@/lib/repositories/ownTaskRepository";
import { editOwnTaskText } from "@/lib/tasks/ownTasks";
import { EditTaskTextRequest } from "./schema";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ name: string }> };

/** One of the owner's tasks in full, with the version an edit sends back. */
export async function GET(_request: Request, { params }: Params) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { name } = await params;
  try {
    const task = await ownTaskRepo.get(name);
    if (!task) {
      return NextResponse.json(
        { error: "not_found", message: "Not one of your own tasks" },
        { status: 404 },
      );
    }
    return NextResponse.json({
      name: task.name,
      description: task.description,
      schedule: task.schedule,
      timezone: task.timezone ?? null,
      tools: task.tools ?? [],
      brief: task.brief,
      version: task.version,
    });
  } catch (error) {
    console.error("Error reading task:", error);
    return NextResponse.json(
      { error: "failed", message: "Couldn't read the task." },
      { status: 500 },
    );
  }
}

/** The page's edit: the description and the brief. Removes the task's grants, as any change. */
export async function PUT(request: Request, { params }: Params) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { name } = await params;
  const parsed = EditTaskTextRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid", message: "Send description, brief and version." },
      { status: 400 },
    );
  }
  const { version, ...text } = parsed.data;
  try {
    const result = await editOwnTaskText(name, text, version);
    if (result.ok) {
      return NextResponse.json({ name: result.task.name, removedGrants: result.removedGrants });
    }
    switch (result.error) {
      case "invalid":
        return NextResponse.json(
          { error: "invalid", message: "Nothing was saved.", problems: result.problems },
          { status: 400 },
        );
      case "stale":
        return NextResponse.json(
          {
            error: "stale",
            message: "This task changed since you opened it. Reload it and redo your change.",
          },
          { status: 409 },
        );
      case "built_in":
        return NextResponse.json(
          { error: "built_in", message: "Built-in tasks can't be changed." },
          { status: 400 },
        );
      default:
        return NextResponse.json(
          { error: "not_found", message: "Task not found" },
          { status: 404 },
        );
    }
  } catch (error) {
    console.error("Error editing task:", error);
    return NextResponse.json(
      { error: "failed", message: "Couldn't save the task." },
      { status: 500 },
    );
  }
}
