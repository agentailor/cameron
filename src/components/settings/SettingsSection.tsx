import type { ReactNode } from "react";
import { SETTINGS_SECTIONS, type SectionId } from "@/lib/settings/sections";

/** A section's title and one line, then its panels stacked. The label and line come from the registry. */
export const SettingsSection = ({
  id,
  summary,
  children,
}: {
  id: SectionId;
  /** Replaces the registry's line when the page has something more exact to say. */
  summary?: ReactNode;
  children: ReactNode;
}) => {
  const section = SETTINGS_SECTIONS.find((s) => s.id === id)!;
  return (
    <>
      <header>
        <h1 className="text-foreground m-0 text-[22px] leading-tight font-semibold tracking-[-0.01em]">
          {section.label}
        </h1>
        <div className="text-muted-foreground mt-1.5 max-w-prose text-[13px] leading-relaxed">
          {summary ?? section.summary}
        </div>
      </header>
      <div className="mt-8 flex flex-col gap-10">{children}</div>
    </>
  );
};
