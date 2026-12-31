# CSV import

Importing a bank or budgeting-app export is the one bulk write Cameron does, and the only
capability whose failure is **silent**: a wrong date format parses cleanly and books hundreds of
transactions on dates the file never said, and a wrong decimal mark stores 1,250.00 as 1.25.

So the flow is built around two rules:

- **The rows never pass through the model in bulk.** The agent sees headers, a sample, specific
  rows it asks for by number, and a summary — never the file.
- **Nothing is refused without identity.** Every row the importer declines is reported by row
  number, so it can be recovered individually. A count alone is unrecoverable.

## The four tools

| Tool                      | Writes? | Approval  | Purpose                                          |
| ------------------------- | ------- | --------- | ------------------------------------------------ |
| `inspect_csv`             | no      | auto      | Headers, a few sample rows, total count          |
| `validate_csv_import`     | no      | auto      | Parse the whole file, report what _would_ happen |
| `read_csv_rows`           | no      | auto      | Read specific rows by number, raw                |
| `import_transactions_csv` | **yes** | **gated** | Write the rows                                   |

All four live in `src/lib/agent/tools/csvImport.ts`; the parsing internals are in
`src/lib/finance/csv.ts`.

## The flow

**inspect → propose → validate → import.**

1. **`inspect_csv`** returns only headers, ~5 sample rows, and the row count. Header strings must be
   copied into the mapping **exactly** — accents and casing included (`Catégorie`, never
   `Category`). A mapping value that is not a real header is rejected and nothing imports.
2. **Propose the mapping to the user**, including any headers left unmapped and the date format read
   from the sample. `05/07/2026` is 5 July or 7 May depending entirely on the declared format, and
   nothing in the file says which — so it is confirmed, never guessed.
3. **`validate_csv_import`** parses the _whole_ file and writes nothing. The sample is 5 rows out of
   possibly thousands; a format that fits them can still fail most of the file.
4. **`import_transactions_csv`** writes, behind the approval gate.

### Validation is mandatory, and is a separate tool

`import_transactions_csv` returns `validation_required` unless `validate_csv_import` has already run
with the same plan. The plan is fingerprinted over
`(fileKey, mapping, account, currency, dateFormat, decimalSeparator, amountSign, typeDefault, typeValues)` — so changing _only_
the date format is a new plan and must be validated again. The gate checks state the server
recorded, never an argument the model asserts.

It is a separate tool rather than a `dryRun` flag because **approval is keyed by tool name**:
the gate (`agent/approvalGate.ts`) pauses a call by its name alone, via `requiresApproval`. A flag would force either
approving a step that writes nothing — training the user to click through the amber panel that
guards the real write — or making auto-approval depend on a model-authored boolean, where a mis-set
flag writes hundreds of rows unattended. As a separate tool the property is structural: it simply
is in `UNGATED_TOOL_NAMES`, not `GATED_TOOL_NAMES`. `approvalGate.test.ts` pins that validation auto-approves and the
import never does.

Both tools share one parse/classify function, so a validated prediction cannot differ from what the
import actually does.

## Recovering refused rows

**Read the refused rows and log them individually. Never re-import the file.**

Refused rows are reported by number in `badDateRows` (date did not match) and `unparsableRows`
(an amount that can't be read safely, an empty note, or cells that don't line up with the header,
each with a `reason`). Row numbers are **1-based over data
rows, header excluded** — one convention, produced by `dataRowNumber()` and read back by
`read_csv_rows`, which echoes each number beside its content so a mismatch is self-evident.

```
import → badDateRows: [{ row: 7, value: "07/09/2026" }]
       → read_csv_rows({ rows: [7] })     // raw row, keyed by header
       → log_expense(...)                  // corrected, one row, gated as usual
```

`read_csv_rows` returns rows **raw**, not mapped: a row is usually being read _because_ mapping it
failed, so showing our interpretation would show our bug instead of the file. It is bounded, and
row numbers outside the file come back in `missing` rather than being silently dropped.

Re-importing to rescue a few rows is the failure mode this design exists to prevent — see
[Duplicates](#duplicates).

### Few refused vs. most refused

The two need opposite responses, and validation's `hint` says which:

- **A few rows refused** — ordinary data messiness. Import the good rows, recover the rest
  individually.
- **Most rows refused** — the mapping or `dateFormat` is wrong. Fix it and validate again; nothing
  has been written, so this costs nothing.

## Amounts

Banks write the same amount as `1,250.00`, `1.250,00`, `1 250,00` or `1'250.00`, and `1,250` alone
is 1250 in one file and 1.25 in another. So one value never decides: `src/lib/finance/amount.ts`
reads the **whole column** first.

- **The file settles it.** `4,50` or `1.250,00` anywhere proves the comma is the decimal mark, and
  every other value is read that way. This is the usual case, and nothing is asked.
- **It can't be settled.** If every value with a separator reads two ways, or some values only work
  with a dot and others only with a comma, both tools return `amount_format_unclear` with examples
  and both readings, and nothing is imported. The agent asks the owner, then passes the answer as
  `decimalSeparator`.
- **`decimalSeparator` is only an answer to that question.** The server uses it for a column it has
  already reported as unclear, and ignores it before, so the agent can't decide for the owner. An
  owner who answered before that isn't asked again: the error says to validate again with their answer. A
  mark the file contradicts is refused (`amount_format_contradicted`).

A value that doesn't fit is refused by row number, never rounded or cleaned up:

| `reason`             | Example                                                   | Why                                                                               |
| -------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `amount_unparseable` | `Ref 12345`, `2026-07-05`, `1.2E+05`, `12.50 (was 20.00)` | Not one amount with an optional sign and currency                                 |
| `amount_ambiguous`   | `1,234` beside `12,50`                                    | Three decimals or thousands? The column's mark doesn't prove it                   |
| `amount_too_precise` | `0.00012345`                                              | The ledger keeps two decimals, and rounding would change the amount               |
| `amount_too_large`   | `1000000000000.00`                                        | More than the ledger can hold                                                     |
| `extra_columns`      | unquoted `Rent,1,250.00` in a comma file                  | The amount split in two and moved every cell after it. Empty extra cells are fine |

Ambiguity is checked before precision on purpose. Otherwise `1,234` would become 1234 only because
1.234 can't be stored, which is a guess.

**The owner sees what was read.** Validation and the import both return `amounts`: rows and total
for money out and in, and the three largest rows as the file writes them beside the value to store.
When the file doesn't give a direction, the card says every row counts as the same one.
The approval card shows all of this (`CsvAmounts.tsx`), taken from the matching validation (`editPreview.ts`).
A misread amount shows there first.

## Direction

Amounts are stored positive, so money in or out is a separate fact. `src/lib/finance/direction.ts`
takes it from the first of these that applies:

1. **A type column** mapped as `type`, read with `typeValues`. A value in neither list is refused
   (`type_unrecognized`) and named in `unrecognizedTypeValues`, so the agent can complete
   `typeValues` and validate again. An empty cell counts as the value `""`.
2. **The owner's explanation of the sign**, `amountSign`: `negative_is_expense` (most bank accounts)
   or `positive_is_expense` (many card statements). A `CR` suffix is always money in and `DR` money
   out.
3. **The default** (`typeDefault`, else expense), only when every amount has the same sign. The
   approval card then says the file doesn't give a direction.

With no type column and **different signs**, both tools return `direction_unclear` with one example
of each, and nothing is imported until the owner says what a minus means. As with
`decimalSeparator`, an `amountSign` passed before that error doesn't skip it, and an owner who
answered early isn't asked again. A column written only
with `+` is asked about too.

With a type column, a row whose sign goes against the other rows of its type is refused as
`sign_contradicts_type`. A `-20.00` among positive purchases is usually a refund, and counting it as
spending would be wrong by twice its amount. If many rows are refused this way, the column isn't
really about direction (`TRANSFER`, `CARD`): leave it out and let the sign decide.

Separate debit and credit columns aren't supported: only one amount column can be mapped, so the
rows of the other are refused as `amount_unparseable`.

## Dates

Dates are parsed with an agent-supplied `dateFormat` (a date-fns pattern), confirmed with the user.
A row whose value does not match is **reported, never dated `now()`**.

A declared format carrying a time absorbs rows without one: `parseDate` retries once against the
format truncated at its first time token, so a file mixing `06/09/2026 22:41:15` with a bare
`07/09/2026` imports whole. Those rows land at `00:00:00` and are counted in **`datesWithoutTime`** —
midnight is a fallback nobody chose, so it is reported rather than implied.

Truncation can only drop precision, never reinterpret field order: `07/09/2026` is 7 September under
both `dd/MM/yyyy HH:mm:ss` and `dd/MM/yyyy`. The DD/MM-vs-MM/DD ambiguity is still refused outright.

Parsed wall-clock components are reinterpreted as UTC so the stored calendar day matches the file
regardless of server timezone.

## Duplicates

Dedup keys on `(source, external_id)`. **In Postgres `NULL` never equals `NULL`**, so for a file with
no unique-id column the conflict target matches nothing and _nothing is deduplicated_.

The result therefore reports `duplicateDetection: "active" | "unavailable"` plus a warning, rather
than a `skippedDuplicates: 0` that would read as "checked, none found". Never report a check that
did not run.

**Consequence for the agent and the owner:** unless the file has an id column mapped to
`externalId`, importing it twice creates a second copy of every row. This is why row-level recovery
exists — re-running an import to pick up a handful of stragglers duplicates everything that already
landed.

A content-hash surrogate written into `external_id` would make re-imports genuinely idempotent and
is the intended next step; it is not implemented. `NULLS NOT DISTINCT` is **not** an option — it
makes all-NULL rows collide with each other, so a first import would insert one row and silently
drop the rest.

## Currency

Every row lands under one currency code and nothing in the file states it. Before importing, call
`get_config`; if it reports `isSet: false`, ask the user rather than inferring from the file's
language or its merchants. The result echoes `currency` and `currencyWasDefaulted` so a fallback
nobody chose is visible rather than implied.

## Where things live

- `src/lib/finance/amount.ts` — the amount formats: which decimal mark, and what is refused
- `src/lib/finance/direction.ts` — money in or out, from the type column or the sign
- `src/lib/finance/csv.ts` — parsing, mapping, `dataRowNumber()`, `readCsvRows()`
- `src/lib/agent/tools/csvImport.ts` — the four tools, the plan fingerprint, the summary shape
- `src/lib/repositories/transactionRepository.ts` — `importWithCategories()`, the atomic bulk insert
- `src/lib/agent/prompt.ts` — the procedure the agent follows
- Tests beside the code; eval cases in `eval/cases/csvImport.cases.mts`
