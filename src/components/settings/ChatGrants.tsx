"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Pencil } from "lucide-react";
import { GrantEditor } from "@/components/tasks/TaskGrants";
import {
  CHAT_GRANTS_QUERY_KEY,
  fetchChatGrants,
  saveChatGrants,
} from "@/services/chatGrantsService";

/**
 * What Cameron may do in chat without stopping for approval. Nothing by default. Also set from
 * an approval card ("Always allow in chat"); this is where to see and revoke them.
 */
export const ChatGrants = () => {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data, isPending, isError } = useQuery({
    queryKey: CHAT_GRANTS_QUERY_KEY,
    queryFn: fetchChatGrants,
    refetchOnWindowFocus: false,
  });
  const granted = [
    ...(data?.builtIn.filter((t) => t.granted).map((t) => t.tool) ?? []),
    ...(data?.servers.flatMap((s) => s.tools.filter((t) => t.granted).map((t) => t.tool)) ?? []),
    ...(data?.missing.filter((t) => t.granted).map((t) => t.tool) ?? []),
  ];

  return (
    <section
      id="chat-grants"
      aria-labelledby="chat-grants-label"
      className="border-decision-foreground/20 bg-decision min-w-0 rounded-xl border p-4"
    >
      <div className="flex flex-wrap items-start gap-3">
        <span
          aria-hidden
          className="bg-card text-decision-foreground grid h-8 w-8 shrink-0 place-items-center rounded-lg"
        >
          <KeyRound className="h-4 w-4" />
        </span>
        <div className="min-w-[220px] flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2.5">
            <h2
              id="chat-grants-label"
              className="text-foreground m-0 text-sm font-semibold tracking-normal normal-case"
            >
              Allowed in chat without asking
            </h2>
            {data && (
              <span className="text-decision-foreground text-xs">{granted.length} granted</span>
            )}
          </div>
          {isPending && <p className="text-muted-foreground mt-1 text-sm">Loading…</p>}
          {isError && <p className="text-destructive mt-1 text-sm">Couldn&apos;t load grants.</p>}
          {data && !open && (
            <div className="mt-1.5 text-sm">
              {granted.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {granted.map((t) => (
                    <code
                      key={t}
                      className="bg-card text-foreground rounded-md px-2 py-0.5 font-mono text-[11.5px]"
                    >
                      {t}
                    </code>
                  ))}
                </div>
              ) : (
                <p className="text-decision-foreground m-0">
                  Nothing yet: every write and every connected tool asks for your approval.
                </p>
              )}
            </div>
          )}
        </div>
        {data && !open && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="bg-card text-foreground hover:bg-card/70 inline-flex h-8 cursor-pointer items-center gap-2 rounded-md px-3 text-[13px] font-medium transition-colors"
          >
            <Pencil className="h-3.5 w-3.5" />
            Edit
          </button>
        )}
      </div>
      {data && open && (
        <div className="mt-3">
          <GrantEditor
            key={JSON.stringify(data)}
            view={data}
            onDone={() => setOpen(false)}
            onSave={async (tools) => {
              const result = await saveChatGrants(tools);
              if (result.ok) queryClient.setQueryData(CHAT_GRANTS_QUERY_KEY, result.value);
              return result;
            }}
          />
        </div>
      )}
      <p className="text-decision-foreground mt-3 mb-0 text-xs leading-relaxed">
        Applies to every chat from your next message. Deleting a transaction and creating or
        changing tasks always ask. Every granted write is recorded in Activity, with an undo where
        there is one.
      </p>
    </section>
  );
};
