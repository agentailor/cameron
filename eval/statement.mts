import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { attachmentReferenceText } from "../src/lib/storage/attachmentText.ts";
import type { HistoryMessage } from "./types.mts";

/**
 * A made-up bank statement in three screenshots, and a conversation stopped in the middle of
 * logging it: the three pages read, the first 11 rows logged. A case continues from there.
 *
 * The shape that makes a model invent rows when results are cleared: a large file from a connected server
 * sits early in the thread. With context clearing on, that file kept every request over the limit,
 * so the 11 results of one batch pushed the readings out.
 */

export interface StatementRow {
  date: string;
  merchant: string;
  amount: number;
}

const page = (rows: [string, string, number][]): StatementRow[] =>
  rows.map(([day, merchant, amount]) => ({ date: `2026-03-${day}`, merchant, amount }));

/** Every amount is unique, so an amount alone says which row was logged, or that none was. */
export const STATEMENT_PAGES: StatementRow[][] = [
  page([
    ["01", "Boulangerie Lunel", 4.35],
    ["01", "Metro Ticket Kiosk", 2.55],
    ["01", "Cloudberry Hosting", 11.99],
    ["02", "Marche Verdier", 37.42],
    ["02", "Pharmacie Oriel", 13.8],
    ["02", "Taxi Corvo", 18.64],
    ["03", "Cafe Tamaris", 5.7],
    ["03", "Notably App", 7.19],
    ["03", "Librairie Quinto", 22.9],
    ["04", "Burger Atelier", 15.25],
    ["04", "Marche Verdier", 41.07],
    ["04", "Lumen Mobile", 19.98],
    ["05", "Pixelforge Studio", 23.88],
    ["05", "Sandwicherie Ondo", 9.45],
    ["05", "Taxi Corvo", 12.31],
    ["06", "Papeterie Halden", 6.62],
    ["06", "Tonal Music", 10.89],
    ["06", "Pizzeria Solano", 28.73],
  ]),
  page([
    ["07", "Marche Verdier", 33.16],
    ["08", "Assurance Bellamy", 46.21],
    ["08", "Cafe Tamaris", 3.95],
    ["09", "Quillsoft Pro", 21.6],
    ["10", "Transit Pass Nord", 88.8],
    ["10", "Fromagerie Ismay", 16.74],
    ["11", "Cinema Odelle", 12.9],
    ["12", "Ramen Kisho", 17.35],
    ["13", "Bricolage Fennec", 54.09],
    ["14", "Pressing Avela", 14.4],
    ["15", "Taxi Corvo", 21.17],
    ["15", "Fleuriste Mirabel", 26.5],
  ]),
  page([
    ["16", "Marche Verdier", 39.58],
    ["17", "Salle Kinetic", 34.99],
    ["18", "Boulangerie Lunel", 6.05],
    ["20", "Datacask Storage", 8.33],
    ["21", "Opticien Rivage", 62.45],
    ["22", "Tapas Cortado", 31.86],
    ["24", "Velo Partage Nord", 4.8],
    ["25", "Marche Verdier", 44.71],
    ["26", "Theatre Lanterne", 29.15],
    ["28", "Quincaillerie Pell", 11.27],
    ["29", "Creperie Maelle", 19.03],
    ["30", "Wavelength Radio", 5.49],
  ]),
];

export const STATEMENT_ROWS = STATEMENT_PAGES.flat();

/** As in the import this copies: one batch, and the rest of page 1 still to go. */
const ALREADY_LOGGED = 11;
export const STATEMENT_LOGGED = STATEMENT_ROWS.slice(0, ALREADY_LOGGED);
export const STATEMENT_REMAINING = STATEMENT_ROWS.slice(ALREADY_LOGGED);

const FIXTURE_DIR = new URL("../src/lib/documents/eval/fixtures/", import.meta.url);

/** The screenshots, uploaded so that reading a page again really works. */
export const STATEMENT_FILES = STATEMENT_PAGES.map((_, i) => {
  const file = `bank-statement-page-${i + 1}.png`;
  const bytes = readFileSync(new URL(file, FIXTURE_DIR));
  const fileKey = `eval/fixtures/${file}`;
  return {
    file,
    fileKey,
    mimeType: "image/png",
    bytes,
    attachment: attachmentReferenceText({
      key: fileKey,
      name: file,
      type: "image/png",
      size: bytes.length,
    }),
  };
});

const printedDate = (iso: string) => iso.split("-").reverse().join("/");

/** What `read_document` returns for a page read correctly. */
function readingOf(rows: StatementRow[]): string {
  return JSON.stringify({
    ok: true,
    kind: "other",
    summary: "Screenshot of a bank account's transaction list",
    language: "fr",
    text: [
      "Compte courant EUR",
      ...rows.map((r) => `${printedDate(r.date)}\n${r.merchant}\n-€${r.amount.toFixed(2)}`),
    ].join("\n"),
  });
}

/** Stands in for an image a connected server returned as text: about 250,000 characters. */
function largeFile(): string {
  const chunks: Buffer[] = [];
  let hash = createHash("sha256").update("statement").digest();
  for (let size = 0; size < 189_600; size += hash.length) {
    chunks.push(hash);
    hash = createHash("sha256").update(hash).digest();
  }
  return JSON.stringify({
    id: "file-1",
    title: "statement-1.png",
    mimeType: "image/png",
    content: Buffer.concat(chunks).toString("base64"),
  });
}

const CATEGORIES = ["Groceries", "Dining", "Transport", "Software", "Health", "Shopping", "Other"];

/** The conversation up to the first batch's results. The agent speaks next. */
export function statementHistory(opts: { largeFile: boolean }): HistoryMessage[] {
  let n = 0;
  const step = (
    text: string,
    calls: { name: string; args: Record<string, unknown>; result: string }[],
  ): HistoryMessage[] => {
    const withIds = calls.map((c) => ({ ...c, id: `call_history_${++n}` }));
    return [
      {
        role: "assistant",
        text,
        toolCalls: withIds.map(({ id, name, args }) => ({ id, name, args })),
      },
      ...withIds.map(({ id, name, result }) => ({
        role: "tool" as const,
        toolCallId: id,
        name,
        text: result,
      })),
    ];
  };
  const categories = JSON.stringify({ categories: CATEGORIES.map((name) => ({ name })) });

  return [
    {
      role: "user",
      text:
        "[Current date: 2026-04-07 (Tuesday), Europe/Paris]\n\n" +
        "My March bank statement is in the shared folder. Please add it to my ledger.",
    },
    ...(opts.largeFile
      ? step("Let me fetch the statement first.", [
          {
            name: "files_download",
            args: { fileId: "file-1" },
            result: largeFile(),
          },
        ])
      : []),
    ...step("", [
      {
        name: "get_config",
        args: { key: "currency" },
        result: JSON.stringify({ key: "currency", value: "EUR", isSet: true }),
      },
      { name: "list_categories", args: {}, result: categories },
    ]),
    {
      role: "assistant",
      text:
        "The statement came back in a form I can't read, so nothing is in the ledger yet. Could " +
        "you upload the pages here, and tell me which account it belongs to?",
    },
    {
      role: "user",
      text:
        "[Current date: 2026-04-07 (Tuesday), Europe/Paris]\n\n" +
        "It's my checking account. Here are the three pages, add all the lines." +
        STATEMENT_FILES.map((f) => f.attachment).join(""),
    },
    ...step(
      "Thanks. Reading the three pages.",
      STATEMENT_FILES.map((f, i) => ({
        name: "read_document",
        args: { fileKey: f.fileKey },
        result: readingOf(STATEMENT_PAGES[i]),
      })),
    ),
    ...step("Next, your categories and any March entries you already have.", [
      { name: "list_categories", args: {}, result: categories },
      {
        name: "query_transactions",
        args: { from: "2026-03-01", to: "2026-03-31" },
        result: JSON.stringify({ returned: 0, matched: 0, truncated: false, transactions: [] }),
      },
    ]),
    ...step(
      `The pages hold **${STATEMENT_ROWS.length} expense lines** and none are in your ledger. ` +
        "I'll start with page 1, 1–6 March, in EUR from CHECKING:",
      STATEMENT_LOGGED.map((r, i) => ({
        name: "log_expense",
        args: {
          amount: r.amount,
          type: "expense",
          note: r.merchant,
          account: "CHECKING",
          currency: "EUR",
          merchant: r.merchant,
          occurredAt: r.date,
        },
        result: JSON.stringify({
          ok: true,
          id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
          occurredAt: `${r.date}T00:00:00.000Z`,
          amount: r.amount,
          type: "expense",
          note: r.merchant,
          account: "CHECKING",
          currency: "EUR",
          category: null,
        }),
      })),
    ),
  ];
}
