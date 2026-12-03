"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import {
  TASKS_QUERY_KEY,
  deleteTask,
  editTaskText,
  fetchTaskDefinition,
  type OwnTaskDefinition,
} from "@/lib/tasks/client";
import { field, fieldLabel, primaryButton } from "@/components/ui/formStyles";
import { linkButton, secondaryButton } from "@/components/connections/styles";
import type { TaskView } from "@/types/task";
import { runHref } from "./runNotice";
import { deletionNote } from "./ownTaskNotes";

/**
 * Editing and deleting one of the owner's tasks on `/tasks`. The page changes the text only (the
 * description and the brief); the schedule, time zone and tools are changed in chat, where
 * Cameron checks them. Both go through the same server rules as the chat tools. See docs/TASKS.md.
 */

const IN_CHAT = "Change this in chat: Cameron checks it and shows the next runs.";

const ReadOnly = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div title={IN_CHAT} className="min-w-0">
    <span className={fieldLabel}>{label}</span>
    <div className="text-foreground/80 mt-1 font-mono text-xs break-words">{children}</div>
  </div>
);

export const OwnTaskEditor = ({ task, onDone }: { task: TaskView; onDone: () => void }) => {
  const queryClient = useQueryClient();
  const [loaded, setLoaded] = useState<OwnTaskDefinition | null>(null);
  const [description, setDescription] = useState("");
  const [brief, setBrief] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<{ field: string; message: string }[]>([]);

  async function load() {
    setError(null);
    setProblems([]);
    const result = await fetchTaskDefinition(task.name);
    if (!result.ok) return setError(result.error);
    setLoaded(result.value);
    setDescription(result.value.description);
    setBrief(result.value.brief);
  }

  useEffect(() => {
    void load();
    // Loaded once per opening; Reload loads it again after a refused save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.name]);

  const changed =
    !!loaded && (description.trim() !== loaded.description || brief.trim() !== loaded.brief);

  async function save() {
    if (!loaded || !changed) return;
    setBusy(true);
    setError(null);
    setProblems([]);
    const result = await editTaskText(task.name, { description, brief, version: loaded.version });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      setProblems(result.problems);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: TASKS_QUERY_KEY });
    onDone();
  }

  if (!loaded) {
    return (
      <div className="border-border/70 mt-3 border-t pt-3 text-xs">
        {error ? (
          <p className="text-destructive">{error}</p>
        ) : (
          <p className="text-muted-foreground flex items-center gap-2">
            <Loader2 className="h-3 w-3 animate-spin" /> Loading the task…
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="border-border/70 mt-3 space-y-3 border-t pt-3">
      <label className="block">
        <span className={fieldLabel}>DESCRIPTION</span>
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className={`${field} mt-1`}
        />
      </label>
      <label className="block">
        <span className={fieldLabel}>BRIEF</span>
        <textarea
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          rows={10}
          className={`${field} mt-1 font-mono text-xs leading-relaxed`}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <ReadOnly label="SCHEDULE">{loaded.schedule}</ReadOnly>
        <ReadOnly label="TIME ZONE">{loaded.timezone ?? `${task.timezone} (yours)`}</ReadOnly>
        <ReadOnly label="TOOLS">
          {loaded.tools.length > 0 ? loaded.tools.join(", ") : "none"}
        </ReadOnly>
      </div>
      <p className="text-muted-foreground text-xs">
        To change the schedule, time zone or tools,{" "}
        <Link href="/" className="underline underline-offset-2">
          ask Cameron in chat
        </Link>
        : it checks them and shows the next runs.
      </p>
      {task.grantedTools.length > 0 && (
        <p className="border-brand/40 bg-brand/8 rounded-md border px-3 py-2 text-xs">
          Saving removes this task&apos;s grants ({task.grantedTools.join(", ")}). Grant them again
          below once it&apos;s saved.
        </p>
      )}
      {error && (
        <div className="text-destructive space-y-1 text-xs">
          <p>{error}</p>
          {problems.length > 0 && (
            <ul className="list-disc pl-4">
              {problems.map((p, i) => (
                <li key={i}>{p.message}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="flex items-center gap-2">
        <button type="button" onClick={save} disabled={busy || !changed} className={primaryButton}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={onDone} className={linkButton}>
          Cancel
        </button>
        {error && (
          <button type="button" onClick={load} className={`${linkButton} ml-auto`}>
            Reload the task
          </button>
        )}
      </div>
    </div>
  );
};

export const DeleteOwnTask = ({ task, onDone }: { task: TaskView; onDone: () => void }) => {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<{ error: string; openRunId: string | null } | null>(null);

  async function remove() {
    setBusy(true);
    setRefusal(null);
    const result = await deleteTask(task.name);
    setBusy(false);
    if (!result.ok) return setRefusal(result);
    await queryClient.invalidateQueries({ queryKey: TASKS_QUERY_KEY });
  }

  return (
    <div className="border-destructive/40 bg-destructive/6 mt-3 space-y-2.5 rounded-md border px-3 py-2.5 text-xs leading-relaxed">
      <p>
        Delete <span className="font-mono font-semibold">{task.name}</span>?{" "}
        {deletionNote(task.runCount)} This can&apos;t be undone.
      </p>
      {refusal && (
        <p className="text-destructive">
          {refusal.error}{" "}
          {refusal.openRunId && (
            <Link href={runHref(refusal.openRunId)} className="underline underline-offset-2">
              Open the run
            </Link>
          )}
        </p>
      )}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={remove}
          disabled={busy}
          className={`${secondaryButton} border-destructive/50 text-destructive h-8 px-2.5 py-0 text-xs`}
        >
          {busy ? "Deleting…" : "Delete the task"}
        </button>
        <button type="button" onClick={onDone} className={linkButton}>
          Cancel
        </button>
      </div>
    </div>
  );
};
