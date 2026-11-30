import { describe, expect, it } from "vitest";
import { createResendAdapter, repliesOnlyToOwner, toAuthResult, toMalwareScan } from "./adapter";
import { ResendError } from "./client";
import type { ResendReceivedEmail } from "./types";

const API = "https://api.resend.com";
const KEY = "re_test_key";
const OWNER = "owner@example.com";
const INBOX = { id: "inbox-1", email_address: "cameron@example.com", from_name: "Cameron" };

interface Call {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
}

/** A fake Resend: routes "METHOD /path" to a JSON body (or a Response), and records calls. */
function fakeResend(routes: Record<string, unknown | ((call: Call) => unknown)>) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const call: Call = {
      method: init.method ?? "GET",
      url,
      headers: { ...(init.headers as Record<string, string>) },
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const key = url.origin === API ? `${call.method} ${url.pathname}` : `GET ${url.href}`;
    const route = routes[key];
    if (route === undefined) return new Response(`{"name":"not_found"}`, { status: 404 });
    const value = typeof route === "function" ? route(call) : route;
    if (value instanceof Response) return value;
    if (value instanceof Uint8Array) return new Response(value.slice().buffer as ArrayBuffer);
    return new Response(JSON.stringify(value), { status: 200 });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

function receivedEmail(overrides: Partial<ResendReceivedEmail> = {}): ResendReceivedEmail {
  return {
    id: "em-1",
    from: `Owner <${OWNER}>`,
    to: [INBOX.email_address],
    created_at: "2026-11-30T09:00:00.000Z",
    subject: "Fwd: Your receipt",
    html: "<p>Receipt attached.</p>",
    text: "Receipt attached.",
    headers: { "x-ses-virus-verdict": "PASS" },
    reply_to: [],
    message_id: "<abc@mail.example.com>",
    authentication: { spf: "pass", dkim: "pass", dmarc: "pass" },
    attachments: [
      { id: "att-1", filename: "receipt.pdf", content_type: "application/pdf", size: 60242 },
    ],
    ...overrides,
  };
}

const list = <T>(data: T[], has_more = false) => ({ object: "list", has_more, data });
const thread = (id: string, received_at: string) => ({ id, received_at });
const threadEmail = (id: string, direction: "inbound" | "outbound") => ({
  id,
  direction,
  received_at: "2026-11-30T09:00:00.000Z",
});

function baseRoutes(extra: Record<string, unknown> = {}) {
  return {
    "GET /inboxes/inbox-1/agent": { object: "inbox_agent", actions: [] },
    "GET /inboxes/inbox-1": INBOX,
    "GET /inboxes/inbox-1/threads": list([thread("th-1", "2026-11-30T09:05:00.000Z")]),
    "GET /inboxes/inbox-1/threads/th-1/emails": list([
      threadEmail("em-1", "inbound"),
      threadEmail("out-1", "outbound"),
    ]),
    "GET /emails/receiving/em-1": receivedEmail(),
    ...extra,
  };
}

function adapter(routes: Record<string, unknown>, clock = { t: 0 }) {
  const fake = fakeResend(routes);
  const a = createResendAdapter({
    apiKey: KEY,
    inbox: "inbox-1",
    fetch: fake.fetch,
    now: () => clock.t,
  });
  return { adapter: a, calls: fake.calls, clock };
}

const signal = new AbortController().signal;

describe("listRecent", () => {
  it("returns the inbound message ids of recent threads, never outbound ones", async () => {
    const { adapter: a, calls } = adapter(baseRoutes());

    expect(await a.listRecent(signal)).toEqual(["em-1"]);
    const threads = calls.find((c) => c.url.pathname === "/inboxes/inbox-1/threads")!;
    expect(threads.url.searchParams.get("folders")).toBe("inbox,archive,spam");
    expect(threads.headers.Authorization).toBe(`Bearer ${KEY}`);
  });

  it("skips threads with no activity since the cutoff", async () => {
    const { adapter: a, calls } = adapter(baseRoutes());

    const ids = await a.listRecent(signal, { since: new Date("2026-11-30T10:00:00Z") });

    expect(ids).toEqual([]);
    expect(calls.some((c) => c.url.pathname.endsWith("/emails"))).toBe(false);
  });

  it("doesn't re-read a thread whose last activity hasn't changed", async () => {
    const { adapter: a, calls } = adapter(baseRoutes());

    await a.listRecent(signal);
    await a.listRecent(signal);

    expect(calls.filter((c) => c.url.pathname.endsWith("/th-1/emails"))).toHaveLength(1);
  });

  it("pages through a long thread", async () => {
    const { adapter: a } = adapter(
      baseRoutes({
        "GET /inboxes/inbox-1/threads/th-1/emails": (call: Call) =>
          call.url.searchParams.get("after") === "em-1"
            ? list([threadEmail("em-2", "inbound")])
            : list([threadEmail("em-1", "inbound")], true),
      }),
    );

    expect(await a.listRecent(signal)).toEqual(["em-1", "em-2"]);
  });

  it("lists every thread active since the cutoff, across pages, so a burst isn't lost", async () => {
    const all = Array.from({ length: 150 }, (_, i) =>
      thread(`th-${i}`, new Date(Date.UTC(2026, 10, 30, 9, 59) - i * 1000).toISOString()),
    );
    const routes: Record<string, unknown> = {
      ...baseRoutes(),
      "GET /inboxes/inbox-1/threads": (call: Call) =>
        call.url.searchParams.get("after") === "th-99"
          ? list(all.slice(100))
          : list(all.slice(0, 100), true),
    };
    for (const t of all) {
      routes[`GET /inboxes/inbox-1/threads/${t.id}/emails`] = list([
        threadEmail(`em-${t.id}`, "inbound"),
      ]);
    }
    const { adapter: a, calls } = adapter(routes);

    const ids = await a.listRecent(signal, { since: new Date("2026-11-30T09:00:00Z") });

    expect(ids).toHaveLength(150);
    const pages = calls.filter((c) => c.url.pathname === "/inboxes/inbox-1/threads");
    expect(pages.map((c) => c.url.searchParams.get("limit"))).toEqual(["100", "100"]);
  });

  it("stops paging at the first thread idle since the cutoff", async () => {
    const { adapter: a, calls } = adapter(
      baseRoutes({
        "GET /inboxes/inbox-1/threads": list(
          [
            thread("th-1", "2026-11-30T09:05:00.000Z"),
            thread("th-old", "2026-11-01T00:00:00.000Z"),
          ],
          true,
        ),
      }),
    );

    expect(await a.listRecent(signal, { since: new Date("2026-11-30T09:00:00Z") })).toEqual([
      "em-1",
    ]);
    expect(calls.filter((c) => c.url.pathname === "/inboxes/inbox-1/threads")).toHaveLength(1);
    expect(calls.some((c) => c.url.pathname.includes("th-old"))).toBe(false);
  });

  it("leaves out a thread's emails from before the cutoff", async () => {
    const { adapter: a } = adapter(
      baseRoutes({
        "GET /inboxes/inbox-1/threads/th-1/emails": list([
          { id: "em-old", direction: "inbound", received_at: "2026-11-01T00:00:00.000Z" },
          threadEmail("em-1", "inbound"),
        ]),
      }),
    );

    expect(await a.listRecent(signal, { since: new Date("2026-11-30T08:00:00Z") })).toEqual([
      "em-1",
    ]);
  });

  it("reads a new reply in a known thread from where it left off", async () => {
    let active = "2026-11-30T09:05:00.000Z";
    const { adapter: a, calls } = adapter(
      baseRoutes({
        "GET /inboxes/inbox-1/threads": () => list([thread("th-1", active)]),
        "GET /inboxes/inbox-1/threads/th-1/emails": (call: Call) =>
          call.url.searchParams.get("after") === "out-1"
            ? list([threadEmail("em-2", "inbound")])
            : list([threadEmail("em-1", "inbound"), threadEmail("out-1", "outbound")]),
      }),
    );

    await a.listRecent(signal);
    active = "2026-11-30T09:20:00.000Z";
    expect(await a.listRecent(signal)).toEqual(["em-1", "em-2"]);
    const reads = calls.filter((c) => c.url.pathname.endsWith("/th-1/emails"));
    expect(reads.map((c) => c.url.searchParams.get("after"))).toEqual([null, "out-1"]);
  });

  it("continues a thread longer than one poll's pages on the next poll", async () => {
    let n = 0;
    const { adapter: a } = adapter(
      baseRoutes({
        "GET /inboxes/inbox-1/threads/th-1/emails": () => {
          n++;
          return list([threadEmail(`em-${n}`, "inbound")], n < 7);
        },
      }),
    );

    expect(await a.listRecent(signal)).toHaveLength(5); // MAX_EMAIL_PAGES
    expect(await a.listRecent(signal)).toHaveLength(7); // same thread, unchanged, still read on
  });

  it("forgets threads that left the listing", async () => {
    let listed = [thread("th-1", "2026-11-30T09:05:00.000Z")];
    const { adapter: a } = adapter(
      baseRoutes({ "GET /inboxes/inbox-1/threads": () => list(listed) }),
    );

    await a.listRecent(signal);
    listed = [];
    expect(await a.listRecent(signal)).toEqual([]);
    await expect(a.fetch("em-1", signal)).rejects.toMatchObject({ code: "unknown_thread" });
  });

  it("refuses to poll while the inbox's own agent has actions on, and re-checks later", async () => {
    let actions = ["archive"];
    const { adapter: a, clock } = adapter(
      baseRoutes({ "GET /inboxes/inbox-1/agent": () => ({ actions }) }),
    );

    await expect(a.listRecent(signal)).rejects.toMatchObject({ code: "inbox_agent_enabled" });

    actions = [];
    expect(await a.listRecent(signal)).toEqual(["em-1"]);

    actions = ["move_to_trash"];
    clock.t += 11 * 60_000;
    await expect(a.listRecent(signal)).rejects.toBeInstanceOf(ResendError);
  });
});

describe("fetch", () => {
  it("maps a received email, with the thread it was listed in", async () => {
    const { adapter: a } = adapter(baseRoutes());
    await a.listRecent(signal);

    const msg = await a.fetch("em-1", signal);

    expect(msg).toMatchObject({
      id: "em-1",
      threadId: "th-1",
      from: `Owner <${OWNER}>`,
      receivedAt: new Date("2026-11-30T09:00:00.000Z"),
      auth: { spf: "pass", dkim: "pass", dmarc: "pass" },
      subject: "Fwd: Your receipt",
      text: "Receipt attached.",
      malware: "pass",
    });
    expect(msg.attachments).toMatchObject([
      { id: "att-1", filename: "receipt.pdf", contentType: "application/pdf", size: 60242 },
    ]);
  });

  it("gives no verdict for an email from before Resend recorded one", async () => {
    const { adapter: a } = adapter(
      baseRoutes({ "GET /emails/receiving/em-1": receivedEmail({ authentication: null }) }),
    );
    await a.listRecent(signal);

    expect((await a.fetch("em-1", signal)).auth).toBeNull();
  });

  it("refuses a message it never listed: without a thread it can't be replied to", async () => {
    const { adapter: a } = adapter(baseRoutes());
    await expect(a.fetch("em-1", signal)).rejects.toMatchObject({ code: "unknown_thread" });
  });

  it("downloads an attachment from its signed URL without sending the API key there", async () => {
    const bytes = new Uint8Array([37, 80, 68, 70]);
    const cdn = "https://cdn.resend.app/em-1/attachments/att-1?signature=sig";
    const { adapter: a, calls } = adapter(
      baseRoutes({
        "GET /emails/receiving/em-1/attachments/att-1": {
          id: "att-1",
          download_url: cdn,
          expires_at: "2026-11-30T10:00:00.000Z",
        },
        [`GET ${cdn}`]: bytes,
      }),
    );
    await a.listRecent(signal);
    const msg = await a.fetch("em-1", signal);

    expect(await msg.attachments[0].download()).toEqual(bytes);
    const download = calls.find((c) => c.url.origin === "https://cdn.resend.app")!;
    expect(download.headers.Authorization).toBeUndefined();
  });
});

describe("send", () => {
  it("sends from the inbox's address, with its display name and the idempotency key", async () => {
    const { adapter: a, calls } = adapter(baseRoutes({ "POST /emails": { id: "sent-1" } }));

    const result = await a.send({
      to: OWNER,
      message: { subject: "A run needs you", text: "…", idempotencyKey: "run-1:paused" },
    });

    expect(result).toEqual({ id: "sent-1" });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toEqual({
      from: "Cameron <cameron@example.com>",
      to: [OWNER],
      subject: "A run needs you",
      text: "…",
    });
    expect(post.headers["Idempotency-Key"]).toBe("run-1:paused");
  });
});

describe("reply", () => {
  const target = { id: "em-1", threadId: "th-1" };
  const replyPath = "POST /inboxes/inbox-1/threads/th-1/emails/em-1/reply";

  it("replies in the thread when Resend's reply would reach the owner alone", async () => {
    const { adapter: a, calls } = adapter(baseRoutes({ [replyPath]: { id: "r-1" } }));

    await a.reply({
      to: OWNER,
      owners: [OWNER],
      target,
      message: { subject: "", text: "Logged $42.10." },
    });

    const post = calls.find((c) => c.method === "POST")!;
    expect(`${post.method} ${post.url.pathname}`).toBe(replyPath);
    expect(post.body).toEqual({ text: "Logged $42.10." });
  });

  it("never lets a Reply-To redirect it: sends a new email to the owner instead", async () => {
    const { adapter: a, calls } = adapter(
      baseRoutes({
        "GET /emails/receiving/em-1": receivedEmail({ reply_to: ["mallory@evil.example"] }),
        "POST /emails": { id: "sent-1" },
      }),
    );

    await a.reply({
      to: OWNER,
      owners: [OWNER],
      target,
      message: { subject: "", text: "Logged." },
    });

    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].url.pathname).toBe("/emails");
    expect(posts[0].body).toMatchObject({ to: [OWNER], subject: "Re: Fwd: Your receipt" });
  });
});

describe("errors", () => {
  it("turns a 429 into a ResendError with Resend's name and retry-after", async () => {
    const { adapter: a } = adapter(
      baseRoutes({
        "GET /inboxes/inbox-1/threads": new Response(
          JSON.stringify({
            name: "rate_limit_exceeded",
            statusCode: 429,
            message: "Too many requests.",
          }),
          { status: 429, headers: { "retry-after": "2" } },
        ),
      }),
    );

    await expect(a.listRecent(signal)).rejects.toMatchObject({
      code: "rate_limit_exceeded",
      status: 429,
      retryAfter: 2,
    });
  });

  it("never puts the API key in an error message", async () => {
    const { adapter: a } = adapter(
      baseRoutes({ "GET /emails/receiving/em-1": new Response("", { status: 500 }) }),
    );
    await a.listRecent(signal);

    const error = (await a.fetch("em-1", signal).catch((e: unknown) => e)) as Error;

    expect(error.message).not.toContain(KEY);
    expect(error).toMatchObject({ code: "http_500" });
  });
});

describe("mapping helpers", () => {
  it("maps Resend's verdict words", () => {
    expect(toAuthResult("pass")).toBe("pass");
    expect(toAuthResult("fail")).toBe("fail");
    expect(toAuthResult("gray")).toBe("neutral");
    expect(toAuthResult("processing_failed")).toBe("unknown");
    expect(toAuthResult(undefined)).toBe("unknown");
  });

  it("reads the virus verdict as a fail unless every value is PASS", () => {
    expect(toMalwareScan({ "x-ses-virus-verdict": "PASS" })).toBe("pass");
    expect(toMalwareScan({ "X-SES-Virus-Verdict": "FAIL" })).toBe("fail");
    expect(toMalwareScan({ "x-ses-virus-verdict": "FAIL" })).toBe("fail");
    expect(toMalwareScan({ "x-ses-virus-verdict": ["PASS", "FAIL"] })).toBe("fail");
    expect(toMalwareScan({ "x-ses-virus-verdict": "GRAY" })).toBe("fail");
    expect(toMalwareScan({})).toBe("unknown");
    expect(toMalwareScan(null)).toBe("unknown");
  });

  it("knows when a thread reply would reach one owner address and nobody else", () => {
    const owners = [OWNER, "other@example.org"];
    expect(repliesOnlyToOwner({ from: `Owner <${OWNER}>`, reply_to: [] }, owners)).toBe(true);
    expect(repliesOnlyToOwner({ from: "other@example.org", reply_to: null }, owners)).toBe(true);
    expect(repliesOnlyToOwner({ from: "x@y.io", reply_to: [OWNER] }, owners)).toBe(true);
    expect(repliesOnlyToOwner({ from: OWNER, reply_to: ["x@y.io"] }, owners)).toBe(false);
    expect(repliesOnlyToOwner({ from: OWNER, reply_to: [OWNER, "x@y.io"] }, owners)).toBe(false);
    // Two owner addresses at once is refused too: a reply goes to one.
    expect(repliesOnlyToOwner({ from: "x@y.io", reply_to: owners }, owners)).toBe(false);
    expect(repliesOnlyToOwner({ from: "x@y.io", reply_to: null }, owners)).toBe(false);
  });
});
