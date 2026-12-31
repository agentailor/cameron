/**
 * Reading amounts written in a bank's own format. Pure.
 *
 * `1,234` is 1234 in one export and 1.234 in another, so one value can't always say how to read
 * itself. The whole column decides which mark is the decimal one, and when it can't, nothing is
 * read: the owner is asked. Full rules in docs/CSV_IMPORT_FLOW.md ("Amounts").
 */

export type DecimalSeparator = "." | ",";

export type AmountRefusal =
  /** Not an amount: junk, a date, an exponent, two signs, broken grouping. */
  | "amount_unparseable"
  /** Could be thousands or three decimals, and the rest of the column doesn't settle this one. */
  | "amount_ambiguous"
  /** Finer than a cent, which the ledger can't store without rounding. */
  | "amount_too_precise"
  /** Past what the ledger can store. */
  | "amount_too_large";

/** What an amount says about its direction. Parentheses count as "-". */
export type AmountMark = "-" | "+" | "CR" | "DR";

/** An amount split from its mark and currency. `body` is digits with their separators. */
interface AmountToken {
  mark: AmountMark | null;
  body: string;
}

const CURRENCY_CODES = new Set(Intl.supportedValuesOf("currency"));
/** Written forms that are neither an ISO code nor a currency symbol. */
const CURRENCY_WORDS = /^(?:[A-Z]{1,3}\$|S?Fr|F?CFA|kr|zł|Kč|Ft|lei|Rs|Rp|RM|TL|руб|лв)$/iu;

function isCurrency(text: string): boolean {
  return (
    text === "" ||
    /^\p{Sc}$/u.test(text) ||
    CURRENCY_CODES.has(text) ||
    CURRENCY_WORDS.test(text.replace(/\.$/, ""))
  );
}

/** Takes the one sign out of the text around a number, or null when there is more than one. */
function splitSign(text: string): { sign: string; rest: string } | null {
  const signs = text.match(/[+-]/g) ?? [];
  if (signs.length > 1) return null;
  return { sign: signs[0] ?? "", rest: text.replace(/[+-]/, "").trim() };
}

function tokenize(raw: string): AmountToken | null {
  let text = raw
    .replace(/\s+/gu, " ") // includes the non-breaking and narrow spaces used for grouping
    .replace(/[\u2212\u2013]/g, "-")
    .replace(/[\u2019\u02BC`´]/g, "'")
    .trim();
  const inParentheses = /^\((.*)\)$/.exec(text);
  if (inParentheses) text = inParentheses[1].trim();

  // One run of digits and separators; a second number anywhere ("12.50 (was 20.00)") fails.
  const match = /^(\D*)(\d[\d.,' ]*)(\D*)$/u.exec(text);
  if (!match) return null;
  let [, before, body] = match;
  const creditOrDebit = /(?:^|\s)(CR|DR)\.?$/i.exec(match[3]);
  const after = creditOrDebit ? match[3].slice(0, creditOrDebit.index) : match[3];
  body = body.trim();

  // A mark just before the first digit is a decimal (".50"), or the end of "Rs." / "Fr.".
  const leading = /^(.*?)([.,])$/u.exec(before);
  if (leading) {
    if (!/\p{L}$/u.test(leading[1])) {
      before = leading[1];
      body = leading[2] + body;
    } else if (leading[2] === ",") {
      return null;
    }
  }

  const head = splitSign(before);
  const tail = splitSign(after);
  if (!head || !tail || !isCurrency(head.rest) || !isCurrency(tail.rest)) return null;
  const signs = [head.sign, tail.sign].filter(Boolean);
  const marks = [...signs, inParentheses && "-", creditOrDebit?.[1].toUpperCase()].filter(Boolean);
  if (marks.length > 1) return null;

  return { mark: (marks[0] as AmountMark | undefined) ?? null, body };
}

/** Digits alone, or grouped by one character: in threes, or the Indian way (1,23,456). */
function isWholePart(text: string, group: string): boolean {
  if (/^\d+$/.test(text)) return true;
  // Nothing groups after a leading zero, so "0,500" is a decimal and never five hundred.
  if (text.startsWith("0")) return false;
  const parts = text.split(group);
  if (parts.length < 2 || !parts.every((p) => /^\d+$/.test(p))) return false;
  const [first, ...rest] = parts;
  const last = rest.pop()!;
  if (last.length !== 3) return false;
  return (
    (first.length <= 3 && rest.every((p) => p.length === 3)) ||
    (first.length <= 2 && rest.length > 0 && rest.every((p) => p.length === 2))
  );
}

interface Reading {
  whole: string;
  fraction: string;
}

/** The value under one decimal mark, or null when it can't be written that way. */
function readAs(body: string, decimal: DecimalSeparator): Reading | null {
  const [whole, fraction, ...more] = body.split(decimal);
  if (more.length > 0) return null;
  if (fraction !== undefined && !/^\d+$/.test(fraction)) return null;
  const digits = { whole: whole.replace(/\D/g, "") || "0", fraction: fraction ?? "" };
  if (whole === "" && fraction !== undefined) return digits;
  const other = decimal === "." ? "," : ".";
  return [other, "'", " "].some((group) => isWholePart(whole, group)) ? digits : null;
}

const toNumber = (r: Reading) => Number(`${r.whole}.${r.fraction || "0"}`);

/** Which marks this one value can use: one, both with the same result, or both and different. */
function classify(body: string): "." | "," | "either" | "ambiguous" | "unreadable" {
  const dot = readAs(body, ".");
  const comma = readAs(body, ",");
  if (dot && comma) return toNumber(dot) === toNumber(comma) ? "either" : "ambiguous";
  if (dot) return ".";
  if (comma) return ",";
  return "unreadable";
}

export interface AmountExample {
  /** Position in the values given. */
  index: number;
  text: string;
  /** What it is with "." as the decimal mark; null when it can't be read that way. */
  withDot: number | null;
  withComma: number | null;
}

export type AmountFormat =
  | {
      ok: true;
      /** null: nothing in the column depends on it (whole numbers only). */
      decimalSeparator: DecimalSeparator | null;
      decidedBy: "file" | "owner";
      /** Both marks are used as the decimal one, so a value that could be either stays unread. */
      mixed: boolean;
    }
  | {
      ok: false;
      /**
       * `ambiguous`: every value with a separator could be read two ways. `mixed`: some values
       * only work with "." and others only with ",". `contradicted`: the declared mark is one the
       * file never uses as a decimal, while the other one is used.
       */
      problem: "ambiguous" | "mixed" | "contradicted";
      examples: AmountExample[];
    };

const MAX_EXAMPLES = 3;

/** Decides the decimal mark from every value in the column, or says why it can't. */
export function detectAmountFormat(
  values: (string | undefined)[],
  declared?: DecimalSeparator,
): AmountFormat {
  const found = { ".": [] as number[], ",": [] as number[], ambiguous: [] as number[] };
  const bodies = values.map((v) => (v ? (tokenize(v)?.body ?? null) : null));
  bodies.forEach((body, i) => {
    const kind = body === null ? "unreadable" : classify(body);
    if (kind === "." || kind === "," || kind === "ambiguous") found[kind].push(i);
  });

  const example = (index: number): AmountExample => {
    const dot = readAs(bodies[index]!, ".");
    const comma = readAs(bodies[index]!, ",");
    return {
      index,
      text: values[index]!.trim(),
      withDot: dot && toNumber(dot),
      withComma: comma && toNumber(comma),
    };
  };

  const mixed = found["."].length > 0 && found[","].length > 0;
  if (declared) {
    const other = declared === "." ? "," : ".";
    if (found[other].length > 0 && found[declared].length === 0) {
      const examples = found[other].slice(0, MAX_EXAMPLES).map(example);
      return { ok: false, problem: "contradicted", examples };
    }
    return { ok: true, decimalSeparator: declared, decidedBy: "owner", mixed };
  }
  if (mixed) {
    const examples = [found["."][0], found[","][0]].map(example);
    return { ok: false, problem: "mixed", examples };
  }
  if (found["."].length > 0 || found[","].length > 0) {
    const decimalSeparator = found["."].length > 0 ? "." : ",";
    return { ok: true, decimalSeparator, decidedBy: "file", mixed };
  }
  if (found.ambiguous.length > 0) {
    const examples = found.ambiguous.slice(0, MAX_EXAMPLES).map(example);
    return { ok: false, problem: "ambiguous", examples };
  }
  return { ok: true, decimalSeparator: null, decidedBy: "file", mixed };
}

/** numeric(14,2) holds less than this. */
const TOO_LARGE = 1e12;

/** Reads one value under the column's format. The amount is positive; `mark` is its sign. */
export function readAmount(
  raw: string | undefined,
  format: Extract<AmountFormat, { ok: true }>,
): { amount: number; mark: AmountMark | null } | { refused: AmountRefusal } {
  const token = raw ? tokenize(raw) : null;
  if (!token) return { refused: "amount_unparseable" };
  const reading = readAs(token.body, format.decimalSeparator ?? ".");
  if (!reading) return { refused: "amount_unparseable" };

  if (classify(token.body) === "ambiguous") {
    // The column showing its decimal mark proves the OTHER mark groups thousands. It doesn't
    // prove that "1,234" beside "12,50" has three decimals, so only the owner can say that.
    const asDecimals = reading.fraction !== "";
    if (format.mixed || (asDecimals && format.decidedBy === "file")) {
      return { refused: "amount_ambiguous" };
    }
  }
  // After the ambiguity check: "1,234" must not become 1234 because 1.234 can't be stored.
  if (/[1-9]/.test(reading.fraction.slice(2))) return { refused: "amount_too_precise" };
  const amount = toNumber(reading);
  if (amount >= TOO_LARGE) return { refused: "amount_too_large" };
  return { amount, mark: token.mark };
}
