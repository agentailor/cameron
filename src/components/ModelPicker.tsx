import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { useChatModel } from "@/hooks/useChatModel";
import { field, fieldLabel, primaryButton } from "./ui/formStyles";

const quietButton =
  "border-border hover:bg-accent text-foreground inline-flex cursor-pointer items-center rounded-md border px-3 py-1.5 text-sm disabled:cursor-default disabled:opacity-60";

/** The chat's model on the message box: opens a picker for this chat or for every chat. */
export const ModelPicker = () => {
  const { ready, settings, own, fallback, current, setForChat, setDefault } = useChatModel();
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  if (!ready || !settings) return null;

  const close = () => {
    setOpen(false);
    chip.current?.focus();
  };
  const toggle = () => {
    if (open) return close();
    setProvider(current?.provider ?? "");
    setModel(current?.model ?? "");
    setError(null);
    setOpen(true);
  };
  const apply = async (save: () => Promise<void>) => {
    setSaving(true);
    setError(null);
    try {
      await save();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the model.");
    } finally {
      setSaving(false);
    }
  };

  const picked = { provider, model: model.trim() };
  // Chats share the default's endpoint, so without one there is nothing to send to.
  const needsEndpoint =
    !settings.baseUrl && !!settings.providers.find((p) => p.id === provider)?.requiresBaseUrl;
  const incomplete = saving || !provider || !picked.model || needsEndpoint;

  return (
    <div
      ref={root}
      className="relative min-w-0"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={chip}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={own ? "Model for this chat only" : "Default model"}
        className="text-muted-foreground hover:bg-accent hover:text-foreground flex w-full max-w-28 min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[11px] transition-colors sm:max-w-64"
      >
        <span
          aria-hidden
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${current ? "bg-muted-foreground" : "border-muted-foreground border"}`}
        />
        <span className="truncate">{current?.model ?? "Choose a model"}</span>
        {own && <span className="hidden shrink-0 sm:inline">· this chat</span>}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Model"
          className="border-border bg-card absolute bottom-full left-0 z-20 mb-2 flex w-80 max-w-[calc(100vw-3rem)] flex-col gap-3 rounded-lg border p-3.5 shadow-lg"
        >
          <div className="space-y-1">
            <label htmlFor={`${id}-provider`} className={fieldLabel}>
              PROVIDER
            </label>
            <select
              id={`${id}-provider`}
              autoFocus
              value={provider}
              onChange={(e) => {
                const next = e.target.value;
                setProvider(next);
                // A model name from another provider would be silently wrong here.
                setModel(next === current?.provider ? current.model : "");
              }}
              className={field}
            >
              <option value="">Select a provider…</option>
              {settings.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor={`${id}-model`} className={fieldLabel}>
              MODEL
            </label>
            <input
              id={`${id}-model`}
              value={model}
              onChange={(e) => setModel(e.target.value)}
              // Inside the message's form, where Enter would send the message.
              onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
              placeholder="As your provider spells it"
              className={`${field} font-mono`}
            />
          </div>

          {needsEndpoint && (
            <p className="text-muted-foreground m-0 text-xs">
              Set this provider&apos;s base URL in Settings first.
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive m-0 text-xs">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={incomplete}
              onClick={() => apply(() => setForChat(picked))}
              className={primaryButton}
            >
              {saving && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}
              This chat only
            </button>
            <button
              type="button"
              disabled={incomplete}
              onClick={() => apply(() => setDefault(picked))}
              className={quietButton}
            >
              Default for all chats
            </button>
          </div>
          {own && fallback && (
            <button
              type="button"
              disabled={saving}
              onClick={() => apply(() => setForChat(null))}
              className="text-muted-foreground hover:text-foreground cursor-pointer text-left text-xs break-words underline underline-offset-2"
            >
              Go back to the default ({fallback.model})
            </button>
          )}
          <p className="text-muted-foreground m-0 text-xs leading-relaxed">
            Applies from the next message. The default is also what tasks and emails use, and chats
            with their own model keep it.{" "}
            <Link href="/settings/model" className="hover:text-foreground underline">
              Model settings
            </Link>
          </p>
        </div>
      )}
    </div>
  );
};
