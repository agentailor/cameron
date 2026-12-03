import Link from "next/link";
import { CalendarClock } from "lucide-react";
import { NotValidated } from "./TransactionRows";

/**
 * A drafted task, its validation, and the task once created. On the approval card the draft is
 * shown with the server's validation of exactly these arguments (editPreview.ts), never the
 * agent's description of it. A change to one of the owner's tasks (`update_task`) also shows what
 * changes and the grants it removes. See docs/TASKS.md.
 */

type Args = Record<string, unknown>;

interface Validation {
  problems?: { field: string; message: string }[];
  nextRuns?: string[];
  timezone?: { name: string; isOwners: boolean };
  tools?: { name: string; source: string; pauses: boolean }[];
  suggestedGrants?: string[];
  edit?: boolean;
  changes?: Changes;
  removesGrants?: string[];
}

/** Mirrors `TaskChanges` in lib/tasks/ownTasks.ts, which this client file can't import. */
interface Changes {
  description?: { from: string; to: string };
  schedule?: { from: string; to: string };
  timezone?: { from: string | null; to: string | null };
  tools?: { added: string[]; removed: string[] };
  brief?: { from: string; to: string };
}

const Label = ({ children }: { children: string }) => (
  <span className="text-muted-foreground font-mono text-[10px] tracking-[0.13em]">{children}</span>
);

const text = (v: unknown) => (typeof v === "string" ? v : "");

function TaskChanges({ changes }: { changes: Changes }) {
  const rows: [string, string, string][] = [];
  if (changes.description)
    rows.push(["Description", changes.description.from, changes.description.to]);
  if (changes.schedule) rows.push(["Schedule", changes.schedule.from, changes.schedule.to]);
  if (changes.timezone) {
    rows.push(["Time zone", changes.timezone.from ?? "yours", changes.timezone.to ?? "yours"]);
  }
  const tools = changes.tools;
  if (rows.length === 0 && !tools && !changes.brief) return null;
  return (
    <div className="space-y-1">
      <Label>CHANGES</Label>
      <ul className="m-0 list-none space-y-1 p-0">
        {rows.map(([field, from, to]) => (
          <li key={field}>
            <span className="text-muted-foreground">{field}: </span>
            <span className="line-through opacity-70">{from}</span> → <span>{to}</span>
          </li>
        ))}
        {tools && tools.added.length > 0 && (
          <li>
            <span className="text-muted-foreground">Tools added: </span>
            <span className="font-mono text-xs">{tools.added.join(", ")}</span>
          </li>
        )}
        {tools && tools.removed.length > 0 && (
          <li>
            <span className="text-muted-foreground">Tools removed: </span>
            <span className="font-mono text-xs">{tools.removed.join(", ")}</span>
          </li>
        )}
        {changes.brief && (
          <li>
            <details>
              <summary className="text-muted-foreground cursor-pointer">
                Brief changed · the brief before
              </summary>
              <p className="bg-muted/40 m-0 mt-1 rounded-md px-3 py-2 whitespace-pre-wrap">
                {changes.brief.from}
              </p>
            </details>
          </li>
        )}
      </ul>
    </div>
  );
}

export function TaskValidation({ payload }: { payload: Args }) {
  const v = payload as Validation;
  return (
    <div className="space-y-2.5 text-[13px]">
      {v.problems && v.problems.length > 0 && (
        <ul className="border-destructive/40 bg-destructive/6 m-0 list-none space-y-1 rounded-lg border px-3.5 py-2.5">
          {v.problems.map((p, i) => (
            <li key={i}>{p.message}</li>
          ))}
        </ul>
      )}
      {v.edit && v.changes && <TaskChanges changes={v.changes} />}
      {v.nextRuns && v.nextRuns.length > 0 && (
        <div className="space-y-1">
          <Label>
            {`NEXT RUNS · ${v.timezone?.name ?? ""}${v.timezone?.isOwners ? " (yours)" : ""}`}
          </Label>
          <ul className="m-0 list-none space-y-0.5 p-0">
            {v.nextRuns.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}
      {v.tools && v.tools.length > 0 && (
        <div className="space-y-1">
          <Label>TOOLS</Label>
          <ul className="m-0 list-none space-y-0.5 p-0">
            {v.tools.map((t) => (
              <li key={t.name} className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs">{t.name}</span>
                <span className="text-muted-foreground text-xs">
                  {t.source === "built-in" ? "built-in" : `from ${t.source}`}
                  {t.pauses ? " · asks first unless granted" : " · runs without asking"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {v.suggestedGrants && v.suggestedGrants.length > 0 && (
        <p className="text-muted-foreground m-0 text-xs">
          Suggested grants, added only by you on the task&apos;s page:{" "}
          <span className="font-mono">{v.suggestedGrants.join(", ")}</span>
        </p>
      )}
    </div>
  );
}

/** The task to create or change, as the approval card shows it. */
export function TaskDraftPreview({ args, preview }: { args: Args; preview: Args | null }) {
  if (!preview) return <NotValidated />;
  const v = preview as Validation;
  const removes = v.removesGrants ?? [];
  return (
    <div className="space-y-3 text-[13px]">
      <div className="space-y-0.5">
        <p className="m-0 font-mono text-sm">{text(args.name)}</p>
        <p className="text-muted-foreground m-0">{text(args.description)}</p>
      </div>
      <div className="space-y-1">
        <Label>BRIEF</Label>
        <p className="bg-muted/40 m-0 rounded-md px-3 py-2 whitespace-pre-wrap">
          {text(args.brief)}
        </p>
      </div>
      <TaskValidation payload={preview} />
      <p className="text-muted-foreground m-0 text-xs">
        {!v.edit
          ? "Created off, with no grants: it runs only once you turn it on."
          : removes.length > 0
            ? `Removes its ${removes.length === 1 ? "grant" : `${removes.length} grants`} (${removes.join(", ")}): grant them again on its page.`
            : "It has no grants to remove. Whether it's on stays as it is."}
      </p>
    </div>
  );
}

export const isTaskCreated = (p: Args): boolean => p.ok === true && typeof p.name === "string";

/** The created or changed task, and the way to it: Run now, grants and its switch are there. */
export function TaskCreated({ payload }: { payload: Args }) {
  const name = text(payload.name);
  const removed = Array.isArray(payload.removedGrants) ? (payload.removedGrants as string[]) : null;
  return (
    <div className="border-border bg-card flex flex-wrap items-center gap-3 rounded-lg border px-3.5 py-3">
      <CalendarClock className="text-muted-foreground h-4 w-4" aria-hidden />
      <span className="text-sm">
        Task <span className="font-mono">{name}</span>{" "}
        {removed === null
          ? "created, off."
          : removed.length > 0
            ? `changed; its grants were removed (${removed.join(", ")}).`
            : "changed."}
      </span>
      <Link
        href={`/tasks#task-${encodeURIComponent(name)}`}
        className="border-border hover:bg-accent ml-auto rounded-md border px-2.5 py-1 font-mono text-[11px]"
      >
        Open the task →
      </Link>
    </div>
  );
}
