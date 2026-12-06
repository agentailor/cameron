"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { TASKS_QUERY_KEY, fetchTasks, saveTaskLimits } from "@/lib/tasks/client";
import { LimitInputs, toRequest, useDrafts } from "@/components/tasks/LimitInputs";
import { primaryButton } from "@/components/ui/formStyles";
import { Panel, panelBlock } from "@/components/ui/panel";
import type { TaskLimitsView } from "@/types/task";

/** Limits for every task: how many run at once, and the timeout and retries a task inherits. */
const GlobalLimits = ({ limits }: { limits: TaskLimitsView }) => {
  const queryClient = useQueryClient();
  const { drafts, set } = useDrafts(limits.set);
  const [state, setState] = useState<{ busy: boolean; message: string | null; error: boolean }>({
    busy: false,
    message: null,
    error: false,
  });

  async function save() {
    setState({ busy: true, message: null, error: false });
    const result = await saveTaskLimits(
      toRequest(["maxConcurrentRuns", "timeoutMinutes", "maxRetries"], drafts),
    );
    if (!result.ok) return setState({ busy: false, message: result.error, error: true });
    await queryClient.invalidateQueries({ queryKey: TASKS_QUERY_KEY });
    setState({ busy: false, message: "Saved. Applies from the next run.", error: false });
  }

  return (
    <Panel
      id="limits"
      label="Limits"
      aside="all tasks, unless a task sets its own"
      note="A run past its timeout is stopped. Retries are for errors that may pass, like a provider being briefly down. Leave a field empty for the default."
    >
      <div className={`${panelBlock} space-y-3`}>
        <LimitInputs
          idPrefix="global"
          drafts={drafts}
          onChange={set}
          inputs={[
            {
              field: "maxConcurrentRuns",
              label: "Runs at once",
              inherited: `${limits.defaults.maxConcurrentRuns} (default)`,
            },
            {
              field: "timeoutMinutes",
              label: "Timeout, minutes",
              inherited: `${limits.defaults.timeoutMinutes} (default)`,
            },
            {
              field: "maxRetries",
              label: "Retries",
              inherited: `${limits.defaults.maxRetries} (default)`,
            },
          ]}
        />
        <div className="flex items-center gap-3">
          <button type="button" onClick={save} disabled={state.busy} className={primaryButton}>
            {state.busy ? "Saving…" : "Save"}
          </button>
          {state.message && (
            <span
              className={state.error ? "text-destructive text-xs" : "text-muted-foreground text-xs"}
            >
              {state.message}
            </span>
          )}
        </div>
      </div>
    </Panel>
  );
};

/** The limits for every task, moved here from the Tasks page; a task's own limits stay on the task. */
export const TaskLimitsSection = () => {
  const { data, isPending, isError } = useQuery({ queryKey: TASKS_QUERY_KEY, queryFn: fetchTasks });
  if (isPending) return <p className="text-muted-foreground text-sm">Loading�</p>;
  if (isError) return <p className="text-destructive text-sm">Couldn&apos;t load task limits.</p>;
  return <GlobalLimits limits={data.limits} />;
};
