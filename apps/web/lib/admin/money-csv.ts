import { localDateKey } from "@/lib/datetime";

import { SHOP_TIME_ZONE } from "./today";

/**
 * CSV export for the Money admin area (docs/UX-JOURNEYS.md §6.5: "CSV export
 * downloads the selected range").
 *
 * Pure and dependency-free: rows are plain records and this module only turns
 * them into RFC 4180 text. Two safety rules matter:
 *
 * 1. **Formula injection.** A spreadsheet treats a cell starting with `=`,
 *    `+`, `-`, `@`, a tab or a carriage return as a formula. Every such cell is
 *    prefixed with an apostrophe so customer names, notes and categories can
 *    never execute in Excel or Sheets.
 * 2. **Escaping.** Cells containing a quote, comma or newline are quoted and
 *    their quotes doubled, so a name with a comma or a multi-line note stays
 *    one cell.
 *
 * The export carries no tokens: no manage tokens, session tokens or payment
 * link URLs - only provider references (payment/refund ids), a masked mobile
 * and names the admin already sees.
 */

/** Longest note/category text a row can carry into the file. */
export const CSV_INJECTION_PREFIX = "'";

/** Tab and carriage return are dangerous as typed; the rest after whitespace. */
function startsLikeFormula(raw: string): boolean {
  return /^[\t\r]/.test(raw) || /^[=+\-@]/.test(raw.trimStart());
}

/**
 * Inserts the apostrophe right before the formula character, keeping any
 * leading spaces of the original text visible and intact.
 */
function prefixFormula(raw: string): string {
  if (/^[\t\r]/.test(raw)) {
    return `${CSV_INJECTION_PREFIX}${raw}`;
  }

  const match = /^(\s*)([=+\-@])/.exec(raw);

  if (match === null) {
    return raw;
  }

  const index = (match[1] ?? "").length;

  return `${raw.slice(0, index)}${CSV_INJECTION_PREFIX}${raw.slice(index)}`;
}

function normalise(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }

  return value;
}

/**
 * One safe CSV cell: formula-injection prefix first, then RFC 4180 quoting.
 * Numbers are never prefixed (an amount is a number, not a formula).
 */
export function csvCell(value: string | number | null | undefined): string {
  const raw = normalise(value);

  if (raw === "") {
    return "";
  }

  const text = typeof value === "number" || !startsLikeFormula(raw) ? raw : prefixFormula(raw);
  const needsQuotes =
    text.includes('"') ||
    text.includes(",") ||
    text.includes("\n") ||
    text.includes("\r") ||
    text.trim() !== text;

  return needsQuotes ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvRow(cells: readonly (string | number | null | undefined)[]): string {
  return cells.map(csvCell).join(",");
}

export type MoneyCsvType = "payment" | "refund" | "expense";

export interface MoneyCsvRow {
  type: MoneyCsvType;
  /** ISO instant the row happened at (captured, processed or spent). */
  occurredAt: string;
  appointmentId: string | null;
  barber: string | null;
  customer: string | null;
  /** Masked mobile only; the raw number never reaches an export. */
  mobileMasked: string | null;
  /** Payment method, or the expense category for an expense row. */
  method: string | null;
  status: string;
  amountPaise: number;
  /** Provider payment/refund reference: never a token or a link URL. */
  providerRef: string | null;
  note: string | null;
}

export const MONEY_CSV_HEADER = [
  "type",
  "day",
  "occurred_at_utc",
  "appointment_id",
  "barber",
  "customer",
  "mobile_masked",
  "method",
  "status",
  "amount_paise",
  "provider_ref",
  "note",
] as const;

/** The whole file as RFC 4180 text with CRLF line endings and a final newline. */
export function buildMoneyCsv(
  rows: readonly MoneyCsvRow[],
  timeZone: string = SHOP_TIME_ZONE,
): string {
  const lines = [
    csvRow(MONEY_CSV_HEADER),
    ...rows.map((row) =>
      csvRow([
        row.type,
        localDateKey(row.occurredAt, timeZone),
        row.occurredAt,
        row.appointmentId,
        row.barber,
        row.customer,
        row.mobileMasked,
        row.method,
        row.status,
        row.amountPaise,
        row.providerRef,
        row.note,
      ]),
    ),
  ];

  return `${lines.join("\r\n")}\r\n`;
}

/** `money-2026-12-22.csv` for one day, `money-2026-12-01_2026-12-22.csv` for a range. */
export function moneyCsvFilename(from: string, to: string): string {
  return from === to ? `money-${from}.csv` : `money-${from}_${to}.csv`;
}
