/**
 * Inventory rules (Phase 7 T5, docs/SPEC.md A24 and section 10).
 *
 * Pure and deterministic like the other domain modules (docs/SPEC.md section 4):
 * no clock reads, no network and no database. Stock quantities and prices are
 * integers; the rules that decide a movement's sign, a valid product or whether
 * a product is low stock live here so every branch is unit testable.
 *
 * ## Stock movements
 *
 * - purchase and return add stock (delta > 0);
 * - sale and damage remove stock (delta < 0);
 * - adjustment may go either way but is never zero.
 *
 * A stock-after calculation is never negative: the database re-checks the same
 * rule atomically in `apply_stock_movement`.
 *
 * ## Low stock
 *
 * Only an active product can be low stock, and only when its quantity is
 * strictly below its reorder level (`stock_quantity < reorder_level`). The
 * screen derives this from the products themselves, so A24 being switched off
 * never hides a low product from the reorder list.
 */

/** Reasons stored on `stock_movements.reason`, in the enum's order. */
export const STOCK_MOVEMENT_REASONS = [
  "purchase",
  "sale",
  "adjustment",
  "damage",
  "return",
] as const;

export type StockMovementReason = (typeof STOCK_MOVEMENT_REASONS)[number];

export function isStockMovementReason(value: unknown): value is StockMovementReason {
  return (
    typeof value === "string" && (STOCK_MOVEMENT_REASONS as readonly string[]).includes(value)
  );
}

/**
 * Required sign for a movement reason: 1 = must add, -1 = must remove,
 * 0 = either sign (adjustment), still never zero.
 */
export const STOCK_MOVEMENT_REASON_SIGN: Record<StockMovementReason, -1 | 0 | 1> = {
  purchase: 1,
  sale: -1,
  adjustment: 0,
  damage: -1,
  return: 1,
};

/** Product field limits used by both the schemas and the services. */
export const PRODUCT_SKU_MAX_LENGTH = 64;
export const PRODUCT_NAME_MAX_LENGTH = 120;
export const PRODUCT_DESCRIPTION_MAX_LENGTH = 2000;

/** Same rupee ceiling as MAX_PRICE_RUPEES in lib/admin/manage.ts, in paise. */
export const MAX_PRODUCT_PRICE_PAISE = 1_000_000_000;

/** Upper bound for a reorder level and one stock movement's magnitude. */
export const MAX_REORDER_LEVEL = 1_000_000;
export const MAX_MOVEMENT_MAGNITUDE = 1_000_000;

/** Upper bound for a stored stock quantity, well inside a Postgres integer. */
export const MAX_STOCK_QUANTITY_VALUE = 1_000_000_000;

/** Optional note on a stock movement, in characters. */
export const STOCK_NOTE_MAX_LENGTH = 500;

/** Whether a whole number is an integer inside [min, max]. */
function integerInRange(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

/** Whether a delta is legal for a reason: nonzero, bounded and correctly signed. */
export function isValidMovementDelta(reason: unknown, delta: number): boolean {
  if (!isStockMovementReason(reason)) {
    return false;
  }

  if (!integerInRange(delta, -MAX_MOVEMENT_MAGNITUDE, MAX_MOVEMENT_MAGNITUDE) || delta === 0) {
    return false;
  }

  const sign = STOCK_MOVEMENT_REASON_SIGN[reason];

  if (sign > 0) {
    return delta > 0;
  }

  if (sign < 0) {
    return delta < 0;
  }

  return true;
}

/**
 * The resulting stock after a movement, or null when the inputs are not valid
 * integers or the result would fall below zero (or past the stored bound).
 */
export function stockAfter(currentStock: number, delta: number): number | null {
  if (
    !integerInRange(currentStock, 0, MAX_STOCK_QUANTITY_VALUE) ||
    !integerInRange(delta, -MAX_MOVEMENT_MAGNITUDE, MAX_MOVEMENT_MAGNITUDE)
  ) {
    return null;
  }

  const next = currentStock + delta;

  return next < 0 || next > MAX_STOCK_QUANTITY_VALUE ? null : next;
}

export interface LowStockInput {
  stockQuantity: number;
  reorderLevel: number;
  isActive: boolean;
}

export type ReorderState = "inactive" | "low" | "ok";

/**
 * Low stock only applies to an active product whose quantity is strictly below
 * its reorder level. Malformed quantities never claim a reorder alert.
 */
export function isLowStock(input: LowStockInput): boolean {
  return (
    input.isActive === true &&
    integerInRange(input.stockQuantity, 0, MAX_STOCK_QUANTITY_VALUE) &&
    integerInRange(input.reorderLevel, 0, MAX_REORDER_LEVEL) &&
    input.stockQuantity < input.reorderLevel
  );
}

/** The low-stock state used by the screen and the reorder-list derivation. */
export function reorderState(input: LowStockInput): ReorderState {
  if (!input.isActive) {
    return "inactive";
  }

  return isLowStock(input) ? "low" : "ok";
}

/** A SKU is non-blank after trimming and within the column's app limit. */
export function isValidProductSku(value: string): boolean {
  const trimmed = value.trim();

  return trimmed.length > 0 && trimmed.length <= PRODUCT_SKU_MAX_LENGTH;
}

/** A product name is non-blank after trimming and within the app limit. */
export function isValidProductName(value: string): boolean {
  const trimmed = value.trim();

  return trimmed.length > 0 && trimmed.length <= PRODUCT_NAME_MAX_LENGTH;
}

/** A description is optional; when present it must fit the app limit. */
export function isValidProductDescription(value: string | null): boolean {
  return value === null || value.length <= PRODUCT_DESCRIPTION_MAX_LENGTH;
}

/** Price is integer paise, zero or more, under the catalogue ceiling. */
export function isValidProductPricePaise(value: number): boolean {
  return integerInRange(value, 0, MAX_PRODUCT_PRICE_PAISE);
}

/** Reorder level is a whole number, zero or more, within the app bound. */
export function isValidReorderLevel(value: number): boolean {
  return integerInRange(value, 0, MAX_REORDER_LEVEL);
}

/** Stored stock is a whole number, zero or more, within the stored bound. */
export function isValidStockQuantity(value: number): boolean {
  return integerInRange(value, 0, MAX_STOCK_QUANTITY_VALUE);
}

/** Optional note: null, or text within the app limit (trimmed by the schema). */
export function isValidStockNote(value: string | null): boolean {
  return value === null || value.length <= STOCK_NOTE_MAX_LENGTH;
}

/** Parses plain unsigned whole-number text, e.g. a reorder level input. */
export function parseWholeNumberText(value: string): number | null {
  const text = value.trim();

  if (!/^\d+$/.test(text)) {
    return null;
  }

  const parsed = Number(text);

  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * Parses signed whole-number text, e.g. a stock movement delta. A leading `+`
 * is accepted; decimals, spaces inside the number and empty text are not.
 */
export function parseSignedIntegerText(value: string): number | null {
  const text = value.trim();

  if (!/^[+-]?\d+$/.test(text)) {
    return null;
  }

  const parsed = Number(text);

  return Number.isSafeInteger(parsed) ? parsed : null;
}

/** Formats a stored movement delta with an explicit plus for additions. */
export function formatStockDelta(delta: number): string {
  if (!Number.isFinite(delta)) {
    return "";
  }

  const whole = Math.trunc(delta);

  return whole > 0 ? `+${whole}` : String(whole);
}
