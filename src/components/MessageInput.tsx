import { FormEvent, useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import Link from "next/link";
import { ArrowUp, KeyRound, Loader2, Paperclip, X } from "lucide-react";
import { MessageOptions, FileAttachment } from "@/types/message";
import { useModelSettings } from "@/hooks/useModelSettings";
import { MessageNotSentError } from "@/hooks/useChatThread";
import { MAX_ATTACHMENTS } from "@/lib/storage/validation";
import { dragHasFiles, filesFromDrop, filesFromPaste } from "@/lib/chat/transferFiles";
import { clearDraft, readDraft, saveDraft } from "@/lib/chat/drafts";

/** A message that was refused: its text and files go back into the box. */
export interface UnsentMessage {
  text: string;
  attachments: FileAttachment[];
}

interface MessageInputProps {
  onSendMessage: (message: string, opts?: MessageOptions) => Promise<void>;
  isLoading?: boolean;
  maxLength?: number;
  /** What the box starts with (never sent): a link's starter. */
  initialText?: string;
  /** Where unsent text is kept across pages (`draftKeyFor`); none keeps nothing. */
  draftKey?: string;
  /** Put back when the box is empty; the box that sent it still holds it. */
  unsent?: UnsentMessage | null;
}

export const MessageInput = ({
  onSendMessage,
  isLoading = false,
  maxLength = 2000,
  initialText,
  draftKey,
  unsent,
}: MessageInputProps) => {
  const [message, setMessage] = useState(initialText ?? "");
  const [isFocused, setIsFocused] = useState(false);
  const [attachments, setAttachments] = useState<FileAttachment[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  // A link to Settings, not a switcher; nothing until the settings have loaded.
  const { settings } = useModelSettings();
  const model = settings?.configured === false ? "" : (settings?.model ?? "");

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // The key whose draft the box holds. Read after mount, not in useState: the server has no
  // localStorage, so reading it during render would differ from the server's HTML. Saved on
  // typing only (`handleChange`), never from an effect, so a restore can't write back over it.
  const restoredKey = useRef<string | null>(null);

  useEffect(() => {
    if (!draftKey) return;
    // Another thread in the same box: its attachments were for the one before.
    if (restoredKey.current !== null && restoredKey.current !== draftKey) setAttachments([]);
    restoredKey.current = draftKey;
    // A link's starter is what the owner just asked for: it wins over an older draft.
    if (initialText) return;
    setMessage(readDraft(draftKey) ?? "");
  }, [draftKey, initialText]);

  useEffect(() => {
    if (!unsent) return;
    setMessage((current) => current || unsent.text);
    setAttachments((current) => (current.length > 0 ? current : unsent.attachments));
  }, [unsent]);

  const handleChange = (text: string) => {
    setMessage(text);
    if (draftKey) saveDraft(draftKey, text);
  };

  // A link's starter: focus with the caret after it. Nothing is sent.
  useEffect(() => {
    if (!initialText) return;
    const textarea = textareaRef.current;
    textarea?.focus();
    textarea?.setSelectionRange(initialText.length, initialText.length);
  }, [initialText]);

  // Auto-resize textarea based on content
  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.style.height = "auto";
      textarea.style.height = textarea.scrollHeight + "px";
    }
  }, [message]);

  // The one upload path: the attach button, a paste and a drop all come through here, so they
  // share the attachment limit and the upload route's checks.
  const uploadFiles = async (files: File[]) => {
    if (files.length === 0 || isUploading) return;

    const remainingSlots = Math.max(0, MAX_ATTACHMENTS - attachments.length);
    if (remainingSlots <= 0) {
      alert(`You can attach up to ${MAX_ATTACHMENTS} files per message.`);
      return;
    }

    setIsUploading(true);

    try {
      const selectedFiles = files.slice(0, remainingSlots);
      if (selectedFiles.length < files.length) {
        alert(
          `Only the first ${remainingSlots} file(s) were attached (max ${MAX_ATTACHMENTS} attachments).`,
        );
      }

      const uploadPromises = selectedFiles.map(async (file) => {
        const formData = new FormData();
        formData.append("file", file);

        const response = await fetch("/api/agent/upload", {
          method: "POST",
          body: formData,
        });

        if (!response.ok) {
          const error = await response.json();
          throw new Error(error.error || "Upload failed");
        }

        const data = await response.json();
        return {
          url: data.url,
          key: data.key,
          name: data.name,
          type: data.type,
          size: data.size,
        } as FileAttachment;
      });

      const uploadedFiles = await Promise.all(uploadPromises);
      setAttachments((prev) => [...prev, ...uploadedFiles]);
    } catch (error) {
      console.error("File upload error:", error);
      alert(error instanceof Error ? error.message : "Failed to upload files");
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    // Cleared first, so choosing the same file again still fires a change.
    e.target.value = "";
    await uploadFiles(files);
  };

  // A pasted image (a screenshot, a copied picture) attaches like the button; text pastes as text.
  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = filesFromPaste(e.clipboardData);
    if (files.length === 0) return;
    e.preventDefault();
    if (isLoading) return;
    void uploadFiles(files);
  };

  const canAttach = !isLoading && !isUploading && attachments.length < MAX_ATTACHMENTS;

  const handleDragOver = (e: React.DragEvent) => {
    if (!dragHasFiles(e.dataTransfer.types)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = canAttach ? "copy" : "none";
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    // Leaving for a child of the box is not leaving the box.
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!dragHasFiles(e.dataTransfer.types)) return;
    e.preventDefault();
    setIsDragging(false);
    if (!canAttach) return;
    void uploadFiles(filesFromDrop(e.dataTransfer));
  };

  const removeAttachment = (key: string) => {
    setAttachments((prev) => prev.filter((att) => att.key !== key));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if ((!message.trim() && attachments.length === 0) || isLoading) return;

    // Cleared before sending: the first message on the new-chat screen swaps this box for the
    // thread's own, so nothing after the await would run here to clear it.
    if (draftKey) clearDraft(draftKey);
    try {
      await onSendMessage(message, {
        tools: [],
        attachments: attachments.length > 0 ? attachments : undefined,
      });
    } catch (error) {
      // Not sent: the box keeps its text and files. The thread says why and saved the draft.
      if (error instanceof MessageNotSentError) return;
      if (draftKey) saveDraft(draftKey, message);
      throw error;
    }
    setMessage("");
    setAttachments([]);
  };

  const remainingChars = maxLength - message.length;
  const isNearLimit = remainingChars < maxLength * 0.1;
  const canSend = (message.trim() || attachments.length > 0) && !isLoading;

  return (
    <form onSubmit={handleSubmit} className="relative">
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`bg-card relative mx-auto flex max-w-3xl flex-col rounded-xl border transition-colors ${
          isFocused || isDragging ? "border-brand" : "border-border"
        }`}
      >
        {/* Input */}
        <div className="px-4 pt-3 pb-2">
          {attachments.length > 0 && (
            <div className="mb-2 flex max-h-36 flex-wrap gap-2 overflow-y-auto sm:max-h-none">
              {attachments.map((attachment) => (
                <div
                  key={attachment.key}
                  className="bg-muted flex items-center gap-2 rounded-md px-3 py-1.5 text-sm"
                >
                  <span className="max-w-50 truncate">{attachment.name}</span>
                  <span className="text-muted-foreground text-xs">
                    ({attachment.size < 1024 ? "<1KB" : `${(attachment.size / 1024).toFixed(0)}KB`})
                  </span>
                  <button
                    type="button"
                    onClick={() => removeAttachment(attachment.key)}
                    className="text-muted-foreground hover:text-foreground ml-1"
                    aria-label="Remove attachment"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-start gap-2.5">
            <span aria-hidden className="text-brand-dim mt-0.5 font-mono text-sm leading-6">
              $
            </span>
            <textarea
              value={message}
              ref={textareaRef}
              onChange={(e) => handleChange(e.target.value)}
              onFocus={() => setIsFocused(true)}
              onBlur={() => setIsFocused(false)}
              onPaste={handlePaste}
              placeholder="Ask about your money…"
              className="placeholder:text-muted-foreground max-h-50 min-h-12 w-full flex-1 resize-none overflow-auto bg-transparent leading-6 focus:outline-none"
              rows={1}
              aria-label="Message input"
              disabled={isLoading}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit(e);
                }
              }}
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,application/pdf,text/markdown,text/plain,.md,.markdown,.txt"
            onChange={handleFileSelect}
            className="hidden"
            aria-label="File upload"
          />
        </div>

        {/* Toolbar */}
        <div className="border-border bg-background flex items-center justify-between gap-3 rounded-b-xl border-t px-3 py-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {settings && (
              <Link
                href="/settings/model"
                title="Model settings"
                className="text-muted-foreground hover:bg-accent hover:text-foreground flex max-w-28 min-w-0 items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[11px] transition-colors sm:max-w-48"
              >
                <span
                  aria-hidden
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${model ? "bg-muted-foreground" : "border-muted-foreground border"}`}
                />
                <span className="truncate">{model || "Choose a model"}</span>
              </Link>
            )}

            <Link
              href="/settings/capabilities#chat-grants-label"
              title="Tools Cameron may use in chat without asking"
              className="text-muted-foreground hover:bg-accent hover:text-foreground flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[11px] transition-colors"
            >
              <KeyRound aria-hidden className="h-3.5 w-3.5" />
              grants
            </Link>

            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => fileInputRef.current?.click()}
              disabled={!canAttach}
              className="text-muted-foreground h-7 gap-1.5 px-2.5 font-mono text-[11px]"
              aria-label="Attach file"
            >
              {isUploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Paperclip className="h-3.5 w-3.5" />
              )}
              attach
            </Button>
          </div>

          <div className="flex items-center gap-3">
            <span
              className={`font-mono text-[10px] ${isNearLimit ? "text-brand-dim" : "text-muted-foreground"}`}
            >
              {remainingChars}
            </span>

            <Button
              type="submit"
              size="sm"
              disabled={!canSend}
              className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-md p-0 ${
                canSend ? "bg-brand text-brand-foreground hover:bg-brand-bright" : ""
              }`}
              aria-label="Send message"
            >
              {isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowUp className="h-4 w-4" />
              )}
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
};
