"use client";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { MessageInput } from "@/components/MessageInput";
import { SpendLimitNotice } from "@/components/settings/SpendLimitNotice";
import { SETTINGS_TAGS_KEY } from "@/components/settings/SettingsNav";
import { field, fieldLabel, primaryButton } from "@/components/ui/formStyles";
import { useModelSettings } from "@/hooks/useModelSettings";
import { DEFAULT_CURRENCY } from "@/lib/config/catalog";
import { currencyFromLocale, zoneFromBrowser } from "@/lib/firstRun/browserDefaults";
import { GET_STARTED_MESSAGE } from "@/lib/chat/starter";
import type { ProviderInfo } from "@/services/chatService";
import { settingsFraming, type FirstRunStep, type SettingsFraming } from "@/lib/firstRun/steps";
import type { SendMessage } from "./ChatHero";

/** What a new install needs before it can chat, one step at a time. See docs/UI.md. */

export const FIRST_RUN_QUERY_KEY = ["first-run"] as const;

const STEPS = 2;

const Progress = ({ index }: { index: number }) => (
  <div className="mb-5">
    <div className="flex gap-1.5" aria-hidden>
      {Array.from({ length: STEPS }, (_, i) => (
        <span
          key={i}
          className={`h-1 flex-1 rounded-full ${i <= index ? "bg-brand" : "bg-surface-warm"}`}
        />
      ))}
    </div>
    <p className="text-muted-foreground mt-2 mb-0 font-mono text-[11px] tracking-[0.12em] uppercase">
      Step {index + 1} of {STEPS}
    </p>
  </div>
);

const Heading = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <header className="mb-6">
    <h1 className="text-foreground m-0 text-[22px] leading-tight font-semibold tracking-[-0.01em]">
      {title}
    </h1>
    <p className="text-muted-foreground m-0 mt-1.5 text-[13px] leading-relaxed">{children}</p>
  </header>
);

const ProviderCard = ({
  provider,
  selected,
  onSelect,
}: {
  provider: ProviderInfo;
  selected: boolean;
  onSelect: () => void;
}) => (
  <label
    className={`has-[:focus-visible]:outline-foreground flex cursor-pointer items-center gap-2.5 rounded-xl px-3.5 py-3 text-sm transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 ${
      selected ? "bg-decision text-foreground font-medium" : "bg-surface-warm hover:bg-card"
    }`}
  >
    <input
      type="radio"
      name="provider"
      value={provider.id}
      checked={selected}
      onChange={onSelect}
      className="sr-only"
    />
    {provider.label}
  </label>
);

const ModelStep = () => {
  const queryClient = useQueryClient();
  const { settings, isLoading, save, isSaving, saveError } = useModelSettings();
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");

  const providers = settings?.providers ?? [];
  const selected = providers.find((p) => p.id === provider);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await save({ provider, model, baseUrl: baseUrl || null });
      await queryClient.invalidateQueries({ queryKey: FIRST_RUN_QUERY_KEY });
    } catch {
      // Shown through saveError.
    }
  };

  return (
    <>
      <Progress index={0} />
      <Heading title="Choose Cameron's model">
        Cameron runs on one model for chat, tasks and email. You can change it any time in Settings.
      </Heading>
      {isLoading ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <fieldset className="m-0 border-0 p-0">
            <legend className={`${fieldLabel} mb-2`}>PROVIDER</legend>
            <div className="grid grid-cols-2 gap-2">
              {providers.map((p) => (
                <ProviderCard
                  key={p.id}
                  provider={p}
                  selected={p.id === provider}
                  onSelect={() => {
                    setProvider(p.id);
                    // A model name from another provider would be silently wrong here.
                    setModel("");
                    setBaseUrl("");
                  }}
                />
              ))}
            </div>
          </fieldset>

          {selected && (
            <>
              <div className="space-y-1.5">
                <label htmlFor="first-run-model" className={fieldLabel}>
                  MODEL
                </label>
                <input
                  id="first-run-model"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="The model's name, as your provider spells it"
                  autoComplete="off"
                  spellCheck={false}
                  className={`${field} font-mono`}
                />
              </div>
              {selected.requiresBaseUrl && (
                <div className="space-y-1.5">
                  <label htmlFor="first-run-base-url" className={fieldLabel}>
                    BASE URL
                  </label>
                  <input
                    id="first-run-base-url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="http://localhost:11434/v1"
                    autoComplete="off"
                    spellCheck={false}
                    className={`${field} font-mono`}
                  />
                </div>
              )}
              <p className="text-muted-foreground m-0 text-[13px] leading-relaxed">
                Cameron reads your key from{" "}
                <code className="text-foreground font-mono">{selected.apiKeyEnvVar}</code>
                {selected.apiKeyRequired ? "" : " (optional for a local endpoint)"}, in your own
                environment. It never stores it. {selected.envNote} If a message fails, check the
                key.
              </p>
            </>
          )}

          <SpendLimitNotice providerId={provider} />

          {saveError && (
            <p role="alert" className="text-destructive m-0 text-sm">
              {saveError}
            </p>
          )}
          <button type="submit" disabled={isSaving || !selected} className={primaryButton}>
            {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Continue
          </button>
        </form>
      )}
    </>
  );
};

const FromBrowser = () => (
  <span className="bg-surface-warm text-muted-foreground inline-flex h-[22px] items-center rounded-full px-2.5 text-xs whitespace-nowrap">
    from your browser
  </span>
);

const zones = () =>
  typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];

const SettingsStep = ({
  framing,
  storedCurrency,
}: {
  framing: SettingsFraming;
  storedCurrency: string | null;
}) => {
  const queryClient = useQueryClient();
  // Read in the browser, after Home's data loaded, so server and client never disagree.
  const [guess] = useState(() => {
    const opts = Intl.DateTimeFormat().resolvedOptions();
    return {
      currency: currencyFromLocale(navigator.language, DEFAULT_CURRENCY),
      timezone: zoneFromBrowser(opts.timeZone),
    };
  });
  const [currency, setCurrency] = useState(storedCurrency ?? guess.currency);
  const [timezone, setTimezone] = useState(guess.timezone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const put = async (key: string, value: string): Promise<string | null> => {
    try {
      const res = await fetch("/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, value }),
      });
      const body = await res.json().catch(() => null);
      return res.ok && body?.ok ? null : (body?.message ?? body?.error ?? "Couldn't save.");
    } catch {
      return "Couldn't reach Cameron.";
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    // One write each, through the General section's own route: an invalid value writes nothing.
    const failed = (await put("currency", currency)) ?? (await put("timezone", timezone));
    setBusy(false);
    if (failed) return setError(failed);
    void queryClient.invalidateQueries({ queryKey: SETTINGS_TAGS_KEY });
    await queryClient.invalidateQueries({ queryKey: FIRST_RUN_QUERY_KEY });
  };

  return (
    <>
      {framing.progress && <Progress index={1} />}
      <Heading title={framing.title}>{framing.intro}</Heading>
      <form onSubmit={submit} className="space-y-5">
        <div className="space-y-1.5">
          <label htmlFor="first-run-currency" className={fieldLabel}>
            CURRENCY
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="first-run-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              placeholder="EUR"
              autoComplete="off"
              spellCheck={false}
              className={`${field} max-w-[200px] font-mono`}
            />
            {storedCurrency === null && currency.trim().toUpperCase() === guess.currency && (
              <FromBrowser />
            )}
          </div>
          <p className="text-muted-foreground m-0 text-xs">A three-letter code, like EUR.</p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="first-run-timezone" className={fieldLabel}>
            TIME ZONE
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="first-run-timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="Europe/Paris"
              list="first-run-timezones"
              autoComplete="off"
              spellCheck={false}
              className={`${field} max-w-[260px] font-mono`}
            />
            {guess.timezone !== "" && timezone.trim() === guess.timezone && <FromBrowser />}
          </div>
          <p className="text-muted-foreground m-0 text-xs">
            A name like Europe/Paris, not an abbreviation or an offset.
          </p>
          <datalist id="first-run-timezones">
            {["UTC", ...zones()].map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </div>
        {error && (
          <p role="alert" className="text-destructive m-0 text-sm">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || !currency.trim() || !timezone.trim()}
          className={primaryButton}
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Continue
        </button>
      </form>
    </>
  );
};

/** The next missing step, centred where the chat hero would be. */
export const FirstRun = ({
  step,
  hasData,
  timezoneSet,
  currency,
}: {
  step: Exclude<FirstRunStep, "done">;
  hasData: boolean;
  timezoneSet: boolean;
  currency: string | null;
}) => (
  <div className="flex flex-1 items-center justify-center overflow-y-auto">
    <div className="w-full max-w-xl px-4 py-8">
      {step === "model" ? (
        <ModelStep />
      ) : (
        <SettingsStep
          framing={settingsFraming({ hasData, timezoneSet })}
          storedCurrency={currency}
        />
      )}
    </div>
  </div>
);

/** Both steps done and nothing stored yet: a greeting, one tile that sends, and the message box. */
export const GetStarted = ({
  greeting,
  onSend,
  isSending,
  starter,
  draftKey,
}: {
  greeting: string;
  onSend: SendMessage;
  isSending: boolean;
  starter?: string;
  draftKey: string;
}) => (
  <div className="flex flex-1 items-center justify-center overflow-y-auto">
    <div className="w-full max-w-3xl px-4 py-8">
      <header className="mb-6">
        <h1 className="text-foreground m-0 text-[22px] leading-tight font-semibold tracking-[-0.01em]">
          {greeting}
        </h1>
        <p className="text-muted-foreground m-0 mt-1.5 text-[13px]">
          Nothing is written without your approval, and your data stays on your own server.
        </p>
      </header>
      <div className="bg-surface-warm mb-5 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl px-5 py-4">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-foreground m-0 text-[15px] font-semibold">
            Get started with Cameron
          </h2>
          <p className="text-muted-foreground m-0 mt-1 text-[13px] leading-relaxed">
            Cameron walks you through what it can do and how to bring in your first records.
          </p>
        </div>
        <button
          type="button"
          disabled={isSending}
          onClick={() => void onSend(GET_STARTED_MESSAGE, { tools: [] }).catch(() => {})}
          className={primaryButton}
        >
          Start
        </button>
      </div>
      <MessageInput
        onSendMessage={onSend}
        isLoading={isSending}
        initialText={starter}
        draftKey={draftKey}
      />
    </div>
  </div>
);
