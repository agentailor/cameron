import { listCapabilities } from "@/lib/agent/capabilities";
import { ChatGrants } from "@/components/settings/ChatGrants";
import { ConnectedServersLink } from "@/components/connections/ConnectedServersLink";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { Panel, panelRow, tagClass } from "@/components/ui/panel";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

export default async function CapabilitiesPage() {
  await requireOwnerPage();
  const capabilities = listCapabilities();
  const groups = [...new Set(capabilities.map((c) => c.group))];

  return (
    <SettingsSection
      id="capabilities"
      summary={
        <>
          Cameron&apos;s built-in tools. Anything that changes your ledger stops and asks you first:
          Cameron never writes to it without your approval. Preferences Cameron remembers are shown
          in the chat as they&apos;re saved, and you can forget them in Memory.
          <ConnectedServersLink />
        </>
      }
    >
      {groups.map((group, i) => (
        <Panel key={group} id={`group-${i}`} label={group}>
          <ul>
            {capabilities
              .filter((c) => c.group === group)
              .map((c) => (
                <li key={c.name} className={panelRow}>
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="text-foreground font-mono text-sm font-medium">{c.name}</code>
                    <span className={tagClass(c.gated ? "waiting" : "neutral")}>
                      {c.gated
                        ? "Needs approval"
                        : c.announced
                          ? "Shown when it runs"
                          : "Read-only"}
                    </span>
                  </div>
                  <p className="text-muted-foreground mt-1.5 text-[13px] leading-relaxed">
                    {c.description}
                  </p>
                </li>
              ))}
          </ul>
        </Panel>
      ))}
      <ChatGrants />
    </SettingsSection>
  );
}
