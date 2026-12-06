import Link from "next/link";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { Panel, panelRow } from "@/components/ui/panel";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

const where = [
  {
    href: "/settings/email",
    title: "Email",
    text: "Links and email addresses in a message you send Cameron are hidden before it reads them. Both are on by default.",
  },
  {
    href: "/settings/connections",
    title: "Connections",
    text: "Each server has its own switches for links and email addresses in what its tools return. Both are off by default.",
  },
];

export default async function RedactionPage() {
  await requireOwnerPage();
  return (
    <SettingsSection id="redaction">
      <Panel id="redaction" label="Where it is set">
        <ul>
          {where.map((w) => (
            <li key={w.href}>
              <Link href={w.href} className={`${panelRow} block`}>
                <span className="text-foreground text-sm font-medium">{w.title} →</span>
                <span className="text-muted-foreground mt-0.5 block text-[13px] leading-relaxed">
                  {w.text}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Panel>
    </SettingsSection>
  );
}
