import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Channel, InboundMessage } from "@agentailor/agent-channels";

const h = vi.hoisted(() => ({
  findRunThread: vi.fn(),
  setRunThread: vi.fn(),
  findOpenRunByThread: vi.fn(),
  claimChannelRun: vi.fn(),
  setRunGrants: vi.fn(),
  setRunSummary: vi.fn(),
  updateStatus: vi.fn(),
  findChannelRun: vi.fn(),
  getById: vi.fn(),
  create: vi.fn(),
  clearRunError: vi.fn(),
  grantsForRun: vi.fn(),
  uploadFile: vi.fn(),
  ensureAgent: vi.fn(),
  invoke: vi.fn(),
  getState: vi.fn(),
  recordRunError: vi.fn(),
  sendPlanned: vi.fn(),
  getSetting: vi.fn(),
}));

vi.mock("@/lib/repositories/channelMessageRepository", () => ({
  findRunThread: h.findRunThread,
  setRunThread: h.setRunThread,
}));
vi.mock("@/lib/repositories/taskRepository", () => ({
  findOpenRunByThread: h.findOpenRunByThread,
  claimChannelRun: h.claimChannelRun,
  setRunGrants: h.setRunGrants,
  setRunSummary: h.setRunSummary,
  updateStatus: h.updateStatus,
  findChannelRun: h.findChannelRun,
}));
vi.mock("@/lib/repositories/threadRepository", () => ({
  getById: h.getById,
  create: h.create,
  clearRunError: h.clearRunError,
}));
vi.mock("@/lib/repositories/channelSettingRepository", () => ({ get: h.getSetting }));
vi.mock("@/lib/config/timezone", () => ({
  ownerTimezone: async () => ({ timezone: "Europe/Paris", isSet: true }),
}));
vi.mock("@/lib/tasks/scheduler", () => ({
  grantsForRun: h.grantsForRun,
  recordRunModel: vi.fn(),
}));
vi.mock("@/lib/storage/upload", () => ({ uploadFile: h.uploadFile }));
vi.mock("@/lib/agent", () => ({ ensureAgent: h.ensureAgent }));
vi.mock("@/services/agentService", () => ({ recordRunError: h.recordRunError }));
vi.mock("./notifier", () => ({ sendPlanned: h.sendPlanned, appUrlOrNull: () => "https://app" }));

import { failInterruptedMessage, handleEmail } from "./inbound";

const channel = {} as Channel;
const ctx = () => ({ signal: new AbortController().signal });

function message(overrides: Partial<InboundMessage> = {}): InboundMessage {
  return {
    id: "m1",
    threadId: "provider-t1",
    channel: "email",
    receivedAt: new Date("2026-11-30T08:00:00Z"),
    from: "owner@example.com",
    verdict: "owner",
    auth: { spf: "pass", dkim: "pass", dmarc: "pass" },
    subject: "Fwd: receipt",
    text: "Coffee $4",
    attachments: [],
    malware: "pass",
    ...overrides,
  };
}

const sentContent = () => h.invoke.mock.calls[0][0].messages[0].content;

beforeEach(() => {
  vi.clearAllMocks();
  h.getSetting.mockResolvedValue({ redactLinks: true, redactEmails: true });
  h.findRunThread.mockResolvedValue(null);
  h.findOpenRunByThread.mockResolvedValue(null);
  h.claimChannelRun.mockImplementation(async ({ threadId }) => ({ id: "run-1", ref: threadId }));
  h.grantsForRun.mockResolvedValue(["log_expense"]);
  h.ensureAgent.mockResolvedValue({ invoke: h.invoke, graph: { getState: h.getState } });
  h.getState.mockResolvedValue({ values: { messages: [] }, tasks: [] });
  h.recordRunError.mockResolvedValue({ message: "The model failed." });
  h.uploadFile.mockImplementation(async (_b, key) => `/api/files/${key}`);
});

describe("handleEmail", () => {
  it("runs a new conversation on a new thread, with the email grants", async () => {
    const result = await handleEmail(message(), ctx(), channel);

    expect(result).toEqual({ run: "run-1" });
    const threadId = h.create.mock.calls[0][0].id;
    expect(h.create).toHaveBeenCalledWith({
      id: threadId,
      title: "email · Fwd: receipt",
      kind: "task",
    });
    expect(h.setRunThread).toHaveBeenCalledWith("email", "m1", threadId);
    expect(h.grantsForRun).toHaveBeenCalledWith({ kind: "channel", id: "email" }, "run-1");
    expect(h.ensureAgent).toHaveBeenCalledWith({
      preApprovedTools: ["log_expense"],
      recordWrites: { origin: "email", runId: "run-1", threadId },
    });
    expect(sentContent()).toContain("Coffee $4");
    // Today's date rides on the message, as in chat.
    expect(sentContent()).toMatch(
      /^\[Current date: \d{4}-\d{2}-\d{2} \(\w+\), Europe\/Paris\]\n\n/,
    );
    expect(sentContent()).toContain("An email from the owner, to Cameron's address.");
    expect(h.updateStatus).toHaveBeenCalledWith(
      "run-1",
      expect.anything(),
      expect.objectContaining({ status: "done" }),
    );
  });

  it("redacts the email as the owner's email settings say", async () => {
    const body = "Receipt at https://shop.example/r/1 from billing@shop.example";
    await handleEmail(message({ text: body }), ctx(), channel);
    expect(sentContent()).toContain("Receipt at [link] from [email address]");

    h.getSetting.mockResolvedValue({ redactLinks: false, redactEmails: false });
    await handleEmail(message({ id: "m2", text: body }), ctx(), channel);
    expect(h.invoke.mock.calls.at(-1)![0].messages[0].content).toContain(body);
  });

  it("never reads an unproven sender's mail: no thread, no run, a daily notice instead", async () => {
    expect(await handleEmail(message({ verdict: "unverified" }), ctx(), channel)).toEqual({
      skipped: "unverified",
    });
    expect(h.findRunThread).not.toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
    expect(h.claimChannelRun).not.toHaveBeenCalled();
    expect(h.ensureAgent).not.toHaveBeenCalled();
    const notice = h.sendPlanned.mock.calls[0][1];
    expect(notice).toMatchObject({ kind: "unverified", runId: null });
    expect(notice.key).toMatch(/^unverified:\d{4}-\d{2}-\d{2}$/);
    // Nothing from the message itself goes into the notice.
    expect(notice.message.text).not.toContain("Coffee");
    expect(notice.message.text).not.toContain("receipt");
  });

  it("continues the conversation's thread when a reply arrives", async () => {
    h.findRunThread.mockResolvedValue("thread-1");
    h.getById.mockResolvedValue({ id: "thread-1" });
    await handleEmail(message(), ctx(), channel);
    expect(h.create).not.toHaveBeenCalled();
    expect(h.claimChannelRun).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: "thread-1", messageId: "m1" }),
    );
    expect(sentContent()).toContain("Another email from the owner in this conversation.");
  });

  it("starts a new thread when the owner deleted the old transcript", async () => {
    h.findRunThread.mockResolvedValue("thread-1");
    h.getById.mockResolvedValue(null);
    await handleEmail(message(), ctx(), channel);
    expect(h.create).toHaveBeenCalled();
  });

  it("doesn't read a message while the conversation's run waits on the owner", async () => {
    h.findRunThread.mockResolvedValue("thread-1");
    h.getById.mockResolvedValue({ id: "thread-1" });
    h.findOpenRunByThread.mockResolvedValue({ id: "run-0", status: "paused" });

    expect(await handleEmail(message(), ctx(), channel)).toEqual({
      skipped: "thread_busy",
      openRun: "run-0",
    });
    expect(h.claimChannelRun).not.toHaveBeenCalled();
    expect(h.sendPlanned.mock.calls[0][1]).toMatchObject({
      key: "message:m1:busy",
      runId: "run-0",
    });
  });

  it("does nothing for a message that already has a run", async () => {
    h.claimChannelRun.mockResolvedValue(null);
    expect(await handleEmail(message(), ctx(), channel)).toEqual({ skipped: "already_handled" });
    expect(h.ensureAgent).not.toHaveBeenCalled();
  });

  it("stores readable attachments as fileKeys and names the rest", async () => {
    const download = vi.fn(async () => new TextEncoder().encode("%PDF-1.7 "));
    await handleEmail(
      message({
        attachments: [
          { id: "a1", filename: "receipt.pdf", contentType: "application/pdf", size: 3, download },
          { id: "a2", filename: "rows.csv", contentType: "text/csv", size: 3, download },
        ],
      }),
      ctx(),
      channel,
    );

    expect(h.uploadFile).toHaveBeenCalledTimes(1);
    const [, key, type, name] = h.uploadFile.mock.calls[0];
    expect([type, name]).toEqual(["application/pdf", "receipt.pdf"]);
    const content = sentContent();
    expect(content[0].text).toContain("Attachments not read: rows.csv (text/csv isn't read).");
    expect(content[1].text).toContain(`fileKey: ${key}`);
  });

  it("skips an attachment whose bytes aren't its type, and names it", async () => {
    const fake = vi.fn(async () => new TextEncoder().encode("not a pdf"));
    const real = vi.fn(async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]));
    await handleEmail(
      message({
        attachments: [
          {
            id: "a1",
            filename: "invoice.pdf",
            contentType: "application/pdf",
            size: 9,
            download: fake,
          },
          { id: "a2", filename: "photo.jpg", contentType: "image/jpg", size: 5, download: real },
        ],
      }),
      ctx(),
      channel,
    );

    expect(h.uploadFile).toHaveBeenCalledTimes(1);
    const [, key, type] = h.uploadFile.mock.calls[0];
    expect(type).toBe("image/jpeg");
    expect(key).toMatch(/\.jpg$/);
    const content = sentContent();
    expect(content[0].text).toContain("invoice.pdf (its contents don't match its type)");
  });

  it("stores a JPEG sent as image/png as the JPEG it is", async () => {
    const jpeg = vi.fn(async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]));
    await handleEmail(
      message({
        attachments: [
          { id: "a1", filename: "scan.png", contentType: "image/png", size: 5, download: jpeg },
        ],
      }),
      ctx(),
      channel,
    );
    const [, key, type] = h.uploadFile.mock.calls[0];
    expect(type).toBe("image/jpeg");
    expect(key).toMatch(/[.]jpg$/);
  });

  it("reads no attachment from a message without a clean scan", async () => {
    const download = vi.fn();
    await handleEmail(
      message({
        malware: "unknown",
        attachments: [
          { id: "a1", filename: "r.pdf", contentType: "application/pdf", size: 3, download },
        ],
      }),
      ctx(),
      channel,
    );
    expect(download).not.toHaveBeenCalled();
    expect(sentContent()).toContain("r.pdf (not scanned for malware)");
  });

  it("fails the run when the agent throws, and lets the poller see it", async () => {
    h.invoke.mockRejectedValue(new Error("boom"));
    await expect(handleEmail(message(), ctx(), channel)).rejects.toThrow("boom");
    expect(h.updateStatus).toHaveBeenCalledWith(
      "run-1",
      ["running"],
      expect.objectContaining({ status: "failed", error: "The model failed." }),
    );
  });
});

describe("failInterruptedMessage", () => {
  it("fails a run still running, and leaves a settled one alone", async () => {
    h.findChannelRun.mockResolvedValueOnce({ id: "run-1", status: "running" });
    await failInterruptedMessage("m1", "Interrupted.");
    expect(h.updateStatus).toHaveBeenCalledWith(
      "run-1",
      ["running"],
      expect.objectContaining({ status: "failed", error: "Interrupted." }),
    );

    h.updateStatus.mockClear();
    h.findChannelRun.mockResolvedValueOnce({ id: "run-1", status: "done" });
    await failInterruptedMessage("m1", "Interrupted.");
    expect(h.updateStatus).not.toHaveBeenCalled();
  });
});
