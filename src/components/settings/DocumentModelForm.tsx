"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { useModelSettings } from "@/hooks/useModelSettings";
import type { ModelChoice, ProviderInfo } from "@/services/chatService";
import { field, fieldLabel as label, primaryButton } from "@/components/ui/formStyles";

type Mode = "default" | "other";

const optionCard =
  "border-border has-[:checked]:border-foreground has-[:checked]:bg-background flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3";

const code = "text-foreground font-mono";

/**
 * The optional model for `read_document`. Default = the CAMERON_DOCUMENT_MODEL_* variables, else
 * the chat model; a model saved here wins over both (docs/DOCUMENTS.md, "Which model reads").
 */
export const DocumentModelForm = () => {
  const { settings, isLoading, saveDocumentModel, isSavingDocumentModel, documentModelError } =
    useModelSettings();

  const [mode, setMode] = useState<Mode>("default");
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const seeded = useRef(false);

  // Seed once, like the chat model's form: a refetch would overwrite what the owner is editing.
  useEffect(() => {
    if (!settings || seeded.current) return;
    seeded.current = true;
    const current = settings.documentModel?.saved;
    setMode(current ? "other" : "default");
    setProvider(current?.provider ?? "");
    setModel(current?.model ?? "");
    setBaseUrl(current?.baseUrl ?? "");
  }, [settings]);

  if (isLoading || !settings) {
    return <p className="text-muted-foreground text-sm">Loading…</p>;
  }

  const providers: ProviderInfo[] = settings.providers ?? [];
  const labelOf = (id: string) => providers.find((p) => p.id === id)?.label ?? id;
  const describe = (choice: ModelChoice) => `${labelOf(choice.provider)} · ${choice.model}`;
  const selected = providers.find((p) => p.id === provider);
  const env = settings.documentModel?.env ?? null;
  const envError = settings.documentModel?.envError ?? null;

  const chatModel =
    settings.provider && settings.model
      ? `${labelOf(settings.provider)} · ${settings.model}`
      : "No chat model chosen yet";

  const pick = (next: Mode) => {
    setMode(next);
    setSaved(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaved(null);
    try {
      if (mode === "default") {
        await saveDocumentModel(null);
        setSaved(
          env
            ? `Documents are read by ${env.model}, from your environment.`
            : "Documents are read by the chat model.",
        );
      } else {
        await saveDocumentModel({ provider, model, baseUrl: baseUrl || null });
        setSaved(`Documents are now read by ${model.trim()}.`);
      }
    } catch {
      // Surfaced through documentModelError.
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <p className="text-muted-foreground max-w-prose text-[13px] leading-relaxed">
        Receipts, invoices and PDFs are read with one model call each. Use a different model when
        the chat model can&apos;t see images, when a cheaper one reads well enough, or when you want
        documents read by a local model so they never leave your server.
      </p>

      <fieldset className="space-y-2">
        <legend className="sr-only">Model for reading documents</legend>
        <label className={optionCard}>
          <input
            type="radio"
            name="document-model"
            value="default"
            checked={mode === "default"}
            onChange={() => pick("default")}
            className="accent-foreground mt-1"
          />
          <span className="space-y-0.5">
            <span className="text-foreground block text-sm font-medium">
              {env ? "Default, from your environment" : "Same as the chat model"}
            </span>
            <span className="text-muted-foreground block font-mono text-xs">
              {env ? describe(env) : chatModel}
            </span>
          </span>
        </label>
        <label className={optionCard}>
          <input
            type="radio"
            name="document-model"
            value="other"
            checked={mode === "other"}
            onChange={() => pick("other")}
            className="accent-foreground mt-1"
          />
          <span className="space-y-0.5">
            <span className="text-foreground block text-sm font-medium">A different model</span>
            <span className="text-muted-foreground block text-xs">
              Saved here, it wins over the .env variables.
            </span>
          </span>
        </label>
      </fieldset>

      {envError && (
        <p className="text-sm text-red-600" role="alert">
          The <code className="font-mono">CAMERON_DOCUMENT_MODEL_*</code> variables are set wrong:{" "}
          {envError}{" "}
          {mode === "default"
            ? "Until they are fixed, documents are not read."
            : "A model saved here is used instead."}
        </p>
      )}

      {mode === "default" && env && !envError && (
        <p className="text-muted-foreground max-w-prose text-[13px] leading-relaxed">
          Set by <code className={code}>CAMERON_DOCUMENT_MODEL_PROVIDER</code> and{" "}
          <code className={code}>CAMERON_DOCUMENT_MODEL</code> in your environment. Change them
          there, or pick a different model here.
        </p>
      )}

      {mode === "other" && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="document-provider" className={label}>
                PROVIDER
              </label>
              <select
                id="document-provider"
                value={provider}
                onChange={(e) => {
                  const next = e.target.value;
                  setProvider(next);
                  // A model name from the previous provider would be silently wrong for the new one.
                  const current = settings.documentModel?.saved;
                  const restoring = next === current?.provider;
                  setModel(restoring ? current.model : "");
                  setBaseUrl(restoring ? (current.baseUrl ?? "") : "");
                  setSaved(null);
                }}
                className={field}
              >
                <option value="">Select a provider…</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="document-model" className={label}>
                MODEL
              </label>
              <input
                id="document-model"
                value={model}
                onChange={(e) => {
                  setModel(e.target.value);
                  setSaved(null);
                }}
                placeholder="e.g. gemini-2.5-flash"
                className={`${field} font-mono`}
              />
            </div>
          </div>

          {selected?.requiresBaseUrl && (
            <div className="space-y-1.5">
              <label htmlFor="document-base-url" className={label}>
                BASE URL
              </label>
              <input
                id="document-base-url"
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(e.target.value);
                  setSaved(null);
                }}
                placeholder="http://localhost:11434/v1"
                className={`${field} font-mono`}
              />
            </div>
          )}

          {selected && (
            <div className="border-border bg-muted/40 space-y-2 rounded-lg border p-3 text-xs leading-relaxed">
              <p className="text-muted-foreground">
                It uses the provider&apos;s usual key, from your environment:
              </p>
              <pre className="text-foreground overflow-x-auto font-mono">
                {selected.apiKeyEnvVar}=your_key_here
                {!selected.apiKeyRequired && "   # optional for local endpoints"}
              </pre>
              <p className="text-muted-foreground">
                To give the reading model a key of its own, set{" "}
                <code className={code}>CAMERON_DOCUMENT_MODEL_API_KEY</code>. Do this when it is a
                different OpenAI Compatible endpoint from the chat model&apos;s, so one
                endpoint&apos;s key is never sent to the other.
              </p>
            </div>
          )}
        </div>
      )}

      {documentModelError && <p className="text-sm text-red-600">{documentModelError}</p>}

      {saved && !isSavingDocumentModel && (
        <div className="border-term-green/40 bg-term-green/10 flex items-center gap-2 rounded-md border px-3 py-2">
          <Check className="text-term-green h-4 w-4 shrink-0" />
          <p className="text-foreground text-sm font-medium">{saved}</p>
        </div>
      )}

      <div className="flex items-center gap-3">
        <button type="submit" disabled={isSavingDocumentModel} className={primaryButton}>
          {isSavingDocumentModel && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Save
        </button>
        <span className="text-muted-foreground text-xs">Applies from the next document read.</span>
      </div>
    </form>
  );
};
