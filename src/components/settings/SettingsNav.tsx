"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import {
  SETTINGS_SECTIONS,
  advancedOpenFor,
  sectionHref,
  sectionOfPath,
  type SettingsSection,
  type SettingsTags,
} from "@/lib/settings/sections";

export const SETTINGS_TAGS_KEY = ["settings-tags"] as const;

async function fetchTags(): Promise<SettingsTags> {
  const res = await fetch("/api/settings/tags");
  if (!res.ok) throw new Error("Failed to load tags");
  return (await res.json()).tags;
}

const main = SETTINGS_SECTIONS.filter((s) => s.group === "main");
const advanced = SETTINGS_SECTIONS.filter((s) => s.group === "advanced");

const Item = ({
  section,
  current,
  tag,
}: {
  section: SettingsSection;
  current: boolean;
  tag?: string;
}) => (
  <li>
    <Link
      href={sectionHref(section.id)}
      aria-current={current ? "page" : undefined}
      className={`flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] transition-colors ${
        current
          ? "bg-accent text-foreground font-medium"
          : "text-foreground/80 hover:bg-surface-warm hover:text-foreground"
      }`}
    >
      <span className="min-w-0 flex-1 truncate">{section.label}</span>
      {tag && (
        <span className="text-muted-foreground font-mono text-[11px] font-normal">{tag}</span>
      )}
    </Link>
  </li>
);

/** The sections: a list beside the page, a select on narrow screens. `initialTags` come from the layout. */
export const SettingsNav = ({ initialTags }: { initialTags: SettingsTags }) => {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const currentId = sectionOfPath(pathname)?.id;
  const [toggled, setToggled] = useState(false);
  // Open by the owner, or because the current section is in the group.
  const advancedOpen = toggled || advancedOpenFor(pathname);

  const { data: tags = initialTags, refetch } = useQuery({
    queryKey: SETTINGS_TAGS_KEY,
    queryFn: fetchTags,
    // Placeholder, not initial: the server shares one query client across requests.
    placeholderData: initialTags,
    staleTime: 60_000,
  });
  // A count changes in the section just left; read it again on each move.
  useEffect(() => {
    void refetch();
  }, [pathname, refetch]);

  return (
    <>
      <nav aria-label="Settings sections" className="max-[759px]:hidden">
        <ul className="flex flex-col gap-0.5">
          {main.map((s) => (
            <Item key={s.id} section={s} current={s.id === currentId} tag={tags[s.id]} />
          ))}
        </ul>
        <button
          type="button"
          aria-expanded={advancedOpen}
          aria-controls="settings-advanced"
          onClick={() => setToggled(!advancedOpen)}
          className="text-muted-foreground hover:text-foreground mt-4 flex w-full cursor-pointer items-center gap-1.5 px-2.5 py-1 font-mono text-[11px] font-medium tracking-[0.12em] uppercase"
        >
          <ChevronRight
            className={`h-3 w-3 transition-transform ${advancedOpen ? "rotate-90" : ""}`}
            aria-hidden
          />
          Advanced
        </button>
        <ul id="settings-advanced" hidden={!advancedOpen} className="mt-1 flex flex-col gap-0.5">
          {advanced.map((s) => (
            <Item key={s.id} section={s} current={s.id === currentId} tag={tags[s.id]} />
          ))}
        </ul>
      </nav>
      <div className="min-[760px]:hidden">
        <label htmlFor="settings-section" className="sr-only">
          Settings section
        </label>
        <select
          id="settings-section"
          value={currentId ?? ""}
          onChange={(e) => router.push(`/settings/${e.target.value}`)}
          className="border-border bg-background w-full rounded-md border px-3 py-2 text-sm"
        >
          <optgroup label="Settings">
            {main.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </optgroup>
          <optgroup label="Advanced">
            {advanced.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </optgroup>
        </select>
      </div>
    </>
  );
};
