"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { field, fieldLabel, primaryButton } from "@/components/ui/formStyles";
import { EmailGrants } from "./EmailGrants";
import { Panel, Status, panelBlock, panelRow } from "@/components/ui/panel";
import {
  EMAIL_QUERY_KEY,
  EmailRequestError,
  checkEmail,
  fetchEmailSettings,
  saveEmailSettings,
  sendTestEmail,
  setEmailEnabled,
  type EmailCheck,
  type EmailSettingsInput,
  type TestEmailResult,
  type EmailSettingsView as Settings,
} from "@/services/emailService";

const secondaryButton =
  "border-border hover:bg-accent inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm disabled:cursor-default disabled:opacity-60";

const Switch = ({
  on,
  label,
  disabled,
  onChange,
}: {
  on: boolean;
  label: string;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    onClick={() => onChange(!on)}
    disabled={disabled}
    className={`focus-visible:ring-brand relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-60 ${
      on ? "bg-foreground" : "bg-border"
    }`}
  >
    <span
      className={`bg-card block h-4 w-4 rounded-full transition-transform ${
        on ? "translate-x-[18px]" : "translate-x-0.5"
      }`}
    />
  </button>
);

const toInput = (s: Settings): EmailSettingsInput => ({
  ownerAddresses: s.ownerAddresses.join(", "),
  channelAddress: s.channelAddress,
  notifyNeedsYou: s.notifyNeedsYou,
  notifyFailed: s.notifyFailed,
  includeFigures: s.includeFigures,
  redactLinks: s.redactLinks,
  redactEmails: s.redactEmails,
});

const CheckResult = ({ check }: { check: EmailCheck }) =>
  check.ok ? (
    <Status tone="ok">
      Ready: Cameron reads and writes {check.inbox.emailAddress}
      {check.inbox.fromName ? ` as “${check.inbox.fromName}”` : ""}.
    </Status>
  ) : (
    <Status tone="failed">{check.message}</Status>
  );

export const EmailSettingsView = () => {
  const queryClient = useQueryClient();
  const { data: settings, isLoading } = useQuery({
    queryKey: EMAIL_QUERY_KEY,
    queryFn: fetchEmailSettings,
    refetchOnWindowFocus: false,
  });
  const [draft, setDraft] = useState<EmailSettingsInput | null>(null);
  const [check, setCheck] = useState<EmailCheck | null>(null);
  const [test, setTest] = useState<TestEmailResult | null>(null);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const seeded = useRef(false);

  // Seed once: a refetch after saving would otherwise overwrite what the owner is editing.
  useEffect(() => {
    if (!settings || seeded.current) return;
    seeded.current = true;
    setDraft(toInput(settings));
  }, [settings]);

  const onSettled = (next: Settings) => queryClient.setQueryData(EMAIL_QUERY_KEY, next);
  const fail = (e: unknown) =>
    setError({
      message: e instanceof Error ? e.message : String(e),
      field: e instanceof EmailRequestError ? e.field : undefined,
    });

  const save = useMutation({
    mutationFn: saveEmailSettings,
    onMutate: () => {
      setError(null);
      setSaved(false);
    },
    onSuccess: (next) => {
      onSettled(next);
      setSaved(true);
    },
    onError: fail,
  });
  const runCheck = useMutation({
    mutationFn: checkEmail,
    onMutate: () => setCheck(null),
    onSuccess: setCheck,
    onError: fail,
  });
  const sendTest = useMutation({
    mutationFn: sendTestEmail,
    onMutate: () => setTest(null),
    onSuccess: setTest,
    onError: fail,
  });
  const toggle = useMutation({
    mutationFn: setEmailEnabled,
    onMutate: () => setError(null),
    onSuccess: onSettled,
    onError: fail,
  });

  if (isLoading || !settings || !draft) {
    return <p className="text-muted-foreground text-sm">Loading…</p>;
  }

  const set = <K extends keyof EmailSettingsInput>(key: K, value: EmailSettingsInput[K]) => {
    setDraft({ ...draft, [key]: value });
    setSaved(false);
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(toInput(settings));
  const canEnable =
    settings.ownerAddresses.length > 0 && Boolean(settings.channelAddress) && !dirty;
  const fieldError = (name: string) =>
    error?.field === name ? <p className="text-destructive text-xs">{error.message}</p> : null;

  return (
    <>
      <Panel
        id="email-status"
        label="Email"
        aside={
          settings.enabled ? (
            <Status tone="ok">on since {new Date(settings.enabledAt!).toLocaleString()}</Status>
          ) : (
            <Status tone="idle">off</Status>
          )
        }
        note="Turning email on starts from now: mail already in the inbox is never read."
      >
        <div className={`${panelBlock} flex flex-wrap items-center gap-3`}>
          <Switch
            on={settings.enabled}
            label={settings.enabled ? "Turn email off" : "Turn email on"}
            disabled={toggle.isPending || (!settings.enabled && !canEnable)}
            onChange={(on) => toggle.mutate(on)}
          />
          <span className="text-sm">
            {settings.enabled
              ? "Cameron reads mail from your addresses and writes only to you."
              : canEnable
                ? "Turning it on runs the check first."
                : "Save both addresses to turn email on."}
          </span>
          {toggle.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
        </div>
        {error && !error.field && (
          <p className={`${panelBlock} text-destructive text-xs`}>{error.message}</p>
        )}
      </Panel>

      <Panel
        id="email-addresses"
        label="Addresses"
        note={
          <>
            The Resend API key is read from <code className="font-mono">{settings.apiKeyEnv}</code>{" "}
            ({settings.apiKeySet ? "set" : "not set"}). It is never shown or stored here.
          </>
        }
      >
        <form
          className={`${panelBlock} space-y-4`}
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(draft);
          }}
        >
          <div className="space-y-1.5">
            <label htmlFor="owner-address" className={fieldLabel}>
              YOUR ADDRESSES
            </label>
            <textarea
              id="owner-address"
              rows={2}
              value={draft.ownerAddresses}
              onChange={(e) => set("ownerAddresses", e.target.value)}
              placeholder="you@example.com, invoices@example.com"
              className={`${field} resize-y`}
            />
            <p className="text-muted-foreground text-xs">
              Cameron only reads mail sent from these, and writes to the first. Separate them with
              commas.
            </p>
            {fieldError("ownerAddresses")}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="channel-address" className={fieldLabel}>
              CAMERON&apos;S ADDRESS
            </label>
            <input
              id="channel-address"
              type="email"
              value={draft.channelAddress ?? ""}
              onChange={(e) => set("channelAddress", e.target.value || null)}
              placeholder="cameron@your-domain.com"
              className={field}
            />
            <p className="text-muted-foreground text-xs">
              A Resend inbox on your domain. Turn off all of its built-in agent&apos;s actions.
            </p>
            {fieldError("channelAddress")}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={!dirty || save.isPending} className={primaryButton}>
              {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Save
            </button>
            <button
              type="button"
              onClick={() => runCheck.mutate()}
              disabled={runCheck.isPending || dirty}
              className={secondaryButton}
              title={dirty ? "Save first" : undefined}
            >
              {runCheck.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Check
            </button>
            <button
              type="button"
              onClick={() => sendTest.mutate()}
              disabled={sendTest.isPending || dirty}
              className={secondaryButton}
              title={dirty ? "Save first" : undefined}
            >
              {sendTest.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Send test email
            </button>
            {saved && !dirty && <Status tone="ok">saved</Status>}
            {check && <CheckResult check={check} />}
            {test &&
              (test.ok ? (
                <Status tone="ok">Sent to {test.to}. Check your inbox.</Status>
              ) : (
                <Status tone="failed">{test.message}</Status>
              ))}
          </div>
        </form>
      </Panel>

      <EmailGrants />

      <Panel id="email-alerts" label="What Cameron emails you">
        {(
          [
            ["notifyNeedsYou", "A run needs you", "An approval or a question is waiting."],
            ["notifyFailed", "A run failed", "Something stopped a run before it finished."],
            [
              "includeFigures",
              "Include figures",
              "Off: a headline and a link. On: amounts too, which then sit with your email provider.",
            ],
          ] as const
        ).map(([key, title, detail]) => (
          <div key={key} className={`${panelRow} flex items-center gap-3`}>
            <Switch
              on={draft[key]}
              label={title}
              onChange={(on) => {
                const next = { ...draft, [key]: on };
                setDraft(next);
                save.mutate(next);
              }}
              disabled={save.isPending}
            />
            <div>
              <p className="text-sm">{title}</p>
              <p className="text-muted-foreground text-xs">{detail}</p>
            </div>
          </div>
        ))}
        <p className={`${panelBlock} text-muted-foreground text-xs`}>
          A task&apos;s summary is emailed only if you turn that on for the task.
        </p>
      </Panel>

      <Panel id="email-redaction" label="What Cameron reads of your mail">
        {(
          [
            [
              "redactLinks",
              "Remove links",
              "A receipt's download link often opens it for anyone. Cameron needs none to log it.",
            ],
            [
              "redactEmails",
              "Remove email addresses",
              "Yours, Cameron's and the sender's, before the model reads the email.",
            ],
          ] as const
        ).map(([key, title, detail]) => (
          <div key={key} className={`${panelRow} flex items-center gap-3`}>
            <Switch
              on={draft[key]}
              label={title}
              onChange={(on) => {
                const next = { ...draft, [key]: on };
                setDraft(next);
                save.mutate(next);
              }}
              disabled={save.isPending}
            />
            <div>
              <p className="text-sm">{title}</p>
              <p className="text-muted-foreground text-xs">{detail}</p>
            </div>
          </div>
        ))}
      </Panel>
    </>
  );
};
