"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { linkButton } from "@/components/connections/styles";
import { GrantEditor } from "@/components/tasks/TaskGrants";
import { Panel, panelBlock } from "@/components/ui/panel";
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
    <Panel
      id="chat-grants"
      label="Allowed in chat without asking"
      aside={data ? `${granted.length} granted` : undefined}
      note="Applies to every chat from your next message. Deleting a transaction and creating or changing tasks always ask. Every granted write is recorded in Activity, with an undo where there is one."
    >
      <div className={`${panelBlock} space-y-3`}>
        {isPending && <p className="text-muted-foreground text-sm">Loading…</p>}
        {isError && <p className="text-destructive text-sm">Couldn&apos;t load grants.</p>}
        {data && !open && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span>
              {granted.length > 0 ? (
                <span className="font-mono text-xs">{granted.join(", ")}</span>
              ) : (
                "Nothing yet: every write and every connected tool asks for your approval."
              )}
            </span>
            <button type="button" onClick={() => setOpen(true)} className={linkButton}>
              <KeyRound className="h-3 w-3" />
              edit
            </button>
          </div>
        )}
        {data && open && (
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
        )}
      </div>
    </Panel>
  );
};
