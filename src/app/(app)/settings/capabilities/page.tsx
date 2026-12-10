import { listCapabilities } from "@/lib/agent/capabilities";
import { ChatGrants } from "@/components/settings/ChatGrants";
import { ConnectedServersLink } from "@/components/connections/ConnectedServersLink";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { CapabilityCard } from "@/components/settings/CapabilityCard";
import { Panel } from "@/components/ui/panel";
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
          Cameron&apos;s built-in tools; click (i) on one to see what it does. Anything that changes
          your ledger stops and asks you first: Cameron never writes to it without your approval.
          Preferences Cameron remembers are shown in the chat as they&apos;re saved, and you can
          forget them in Memory.
          <ConnectedServersLink />
        </>
      }
    >
      <ChatGrants />
      {groups.map((group, i) => (
        <Panel key={group} id={`group-${i}`} label={group}>
          <ul className="m-0 grid list-none grid-cols-1 gap-2 px-3.5 pt-1 sm:grid-cols-2">
            {capabilities
              .filter((c) => c.group === group)
              .map((c) => (
                <CapabilityCard
                  key={c.name}
                  name={c.name}
                  gated={c.gated}
                  badge={
                    c.gated ? "Needs approval" : c.announced ? "Shown when it runs" : "Read-only"
                  }
                  description={c.description}
                />
              ))}
          </ul>
        </Panel>
      ))}
    </SettingsSection>
  );
}
