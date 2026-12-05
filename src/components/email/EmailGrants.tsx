"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { linkButton } from "@/components/connections/styles";
import { GrantEditor } from "@/components/tasks/TaskGrants";
import { Panel, panelBlock } from "@/components/ui/panel";
import { EMAIL_GRANTS_QUERY_KEY, fetchEmailGrants, saveEmailGrants } from "@/services/emailService";

/**
 * What a message from the owner may do without stopping for approval. Nothing by default: until
 * a write is granted, a forwarded receipt waits on the run page. Only Cameron's own writes.
 */
export const EmailGrants = () => {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data, isPending, isError } = useQuery({
    queryKey: EMAIL_GRANTS_QUERY_KEY,
    queryFn: fetchEmailGrants,
    refetchOnWindowFocus: false,
  });
  const granted = data?.builtIn.filter((t) => t.granted).map((t) => t.tool) ?? [];

  return (
    <Panel
      id="email-grants"
      label="What a message may do without asking"
      aside={data ? `${granted.length} granted` : undefined}
      note="Cameron only reads mail from your addresses that passes the sender check; anything else gets a notice and is never read. Any other write waits for you in the app. Every granted write is listed on its run page with an undo."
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
                "Nothing yet: every write from email waits for your approval."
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
              const result = await saveEmailGrants(tools);
              if (result.ok) queryClient.setQueryData(EMAIL_GRANTS_QUERY_KEY, result.value);
              return result;
            }}
          />
        )}
      </div>
    </Panel>
  );
};
