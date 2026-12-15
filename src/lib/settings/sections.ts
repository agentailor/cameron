/**
 * The Settings sections: one URL each, in the order the left nav lists them. A ZERO-IMPORT leaf:
 * the nav, the header, `next.config.ts` and the tests all read it.
 */

export type SettingsGroup = "main" | "advanced";

export interface SettingsSection {
  id: string;
  label: string;
  /** What the section's page says under its title. */
  summary: string;
  group: SettingsGroup;
}

export const SETTINGS_SECTIONS = [
  {
    id: "general",
    label: "General",
    summary:
      "What Cameron assumes about you. Cameron can also change these in chat, with your approval.",
    group: "main",
  },
  {
    id: "model",
    label: "Model",
    summary:
      "The model Cameron runs on, for chat, tasks and email, and the one that reads documents.",
    group: "main",
  },
  {
    id: "connections",
    label: "Connections",
    summary:
      "The apps and services Cameron can reach. It asks before using any of their tools, so only connect servers you trust. Changes apply from your next message.",
    group: "main",
  },
  {
    id: "email",
    label: "Email",
    summary:
      "Cameron's own address · it tells you when something needs you · email never approves anything",
    group: "main",
  },
  {
    id: "memory",
    label: "Memory",
    summary:
      "Preferences you told Cameron to keep, or corrections you made. Cameron reads them in every conversation. Forget one and it stops applying from your next message.",
    group: "main",
  },
  {
    id: "security",
    label: "Security",
    summary: "Who is signed in, what the app recorded, and how to end every session.",
    group: "main",
  },
  {
    id: "capabilities",
    label: "What Cameron can do",
    summary:
      "Cameron's built-in tools. Anything that changes your ledger stops and asks you first.",
    group: "advanced",
  },
  {
    id: "limits",
    label: "Task limits",
    summary: "How many scheduled runs go at once, and the timeout and retries a task inherits.",
    group: "advanced",
  },
  {
    id: "redaction",
    label: "Redaction",
    summary: "Links and email addresses can be hidden from the model before it reads them.",
    group: "advanced",
  },
] as const satisfies readonly SettingsSection[];

export type SectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

export const SETTINGS_ROOT = "/settings";

export const sectionHref = (id: string): string => `${SETTINGS_ROOT}/${id}`;

/** The section a pathname is in, or null. */
export function sectionOfPath(pathname: string): SettingsSection | null {
  const [, root, id] = pathname.split("/");
  if (`/${root}` !== SETTINGS_ROOT) return null;
  return SETTINGS_SECTIONS.find((s) => s.id === id) ?? null;
}

export const isSettingsPath = (pathname: string): boolean =>
  pathname === SETTINGS_ROOT || pathname.startsWith(`${SETTINGS_ROOT}/`);

/** The Advanced group starts open when the current section is one of its members. */
export const advancedOpenFor = (pathname: string): boolean =>
  sectionOfPath(pathname)?.group === "advanced";

/** Routes that existed before the sections, and where each goes. Query strings carry over. */
export const LEGACY_REDIRECTS: readonly { source: string; destination: string }[] = [
  { source: "/settings", destination: sectionHref("general") },
  { source: "/connections", destination: sectionHref("connections") },
  { source: "/email", destination: sectionHref("email") },
  { source: "/memory", destination: sectionHref("memory") },
  { source: "/capabilities", destination: sectionHref("capabilities") },
];

/** What a nav item shows after its label, where cheap to read. */
export type SettingsTags = Partial<Record<SectionId, string>>;
