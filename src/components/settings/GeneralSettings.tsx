"use client";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { field, fieldLabel, primaryButton } from "@/components/ui/formStyles";
import { Panel, panelBlock } from "@/components/ui/panel";
import type { OwnerSetting } from "@/lib/config/ownerConfig";
import { SETTINGS_TAGS_KEY } from "./SettingsNav";

const COPY: Record<string, { label: string; hint: string; placeholder: string; fallback: string }> =
  {
    currency: {
      label: "CURRENCY",
      hint: "For amounts that don't name one. A three-letter code, like EUR.",
      placeholder: "EUR",
      fallback: "not set, using the default",
    },
    timezone: {
      label: "TIME ZONE",
      hint: "For today's date and when your tasks run. A name like Europe/Paris, not an abbreviation or an offset.",
      placeholder: "Europe/Paris",
      fallback: "not set, using the server's",
    },
  };

type Saved = { value: string; isSet: boolean };

const SettingRow = ({ setting }: { setting: OwnerSetting }) => {
  const queryClient = useQueryClient();
  const copy = COPY[setting.key];
  const [saved, setSaved] = useState<Saved>({ value: setting.value, isSet: setting.isSet });
  const [draft, setDraft] = useState(setting.isSet ? setting.value : "");
  const [state, setState] = useState<{ busy: boolean; message: string | null; error: boolean }>({
    busy: false,
    message: null,
    error: false,
  });
  if (!copy) return null;
  const inputId = `general-${setting.key}`;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setState({ busy: true, message: null, error: false });
    try {
      const res = await fetch("/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: setting.key, value: draft }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) {
        const message = body?.message ?? body?.error ?? "Couldn't save.";
        return setState({ busy: false, message, error: true });
      }
      setSaved({ value: body.value, isSet: true });
      setDraft(body.value);
      void queryClient.invalidateQueries({ queryKey: SETTINGS_TAGS_KEY });
      setState({ busy: false, message: "Saved.", error: false });
    } catch {
      setState({ busy: false, message: "Couldn't save.", error: true });
    }
  }

  return (
    <form onSubmit={save} className={`${panelBlock} space-y-2`}>
      <label htmlFor={inputId} className={fieldLabel}>
        {copy.label}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={inputId}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={saved.isSet ? copy.placeholder : saved.value}
          list={setting.key === "timezone" ? "general-timezones" : undefined}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={`${inputId}-hint`}
          className={`${field} max-w-[260px] font-mono`}
        />
        <button
          type="submit"
          disabled={state.busy || !draft.trim() || draft.trim() === saved.value}
          className={primaryButton}
        >
          {state.busy ? "Saving…" : "Save"}
        </button>
      </div>
      <p id={`${inputId}-hint`} className="text-muted-foreground text-xs leading-relaxed">
        {copy.hint}
      </p>
      <p className="text-foreground/80 text-xs">
        {saved.isSet ? "Set by you." : `${copy.fallback[0].toUpperCase()}${copy.fallback.slice(1)}`}
        {!saved.isSet && <span className="font-mono"> ({saved.value})</span>}
      </p>
      <p
        role="status"
        className={`min-h-4 text-xs ${state.error ? "text-destructive" : "text-muted-foreground"}`}
      >
        {state.message}
      </p>
    </form>
  );
};

export const GeneralSettings = ({ settings }: { settings: OwnerSetting[] }) => {
  const zones =
    typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return (
    <Panel id="preferences" label="Preferences">
      {settings.map((s) => (
        <SettingRow key={s.key} setting={s} />
      ))}
      <datalist id="general-timezones">
        {["UTC", ...zones].map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
    </Panel>
  );
};
