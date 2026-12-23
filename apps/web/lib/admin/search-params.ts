/**
 * Shared parsing of admin URL search parameters.
 *
 * A repeated query parameter (`?q=a&q=b`) arrives as an array; every admin
 * page wants the first value. One helper keeps that rule identical across the
 * Customers, Money, Insights and Audit screens.
 */

/** A repeated query parameter arrives as an array; the first value wins. */
export function firstSearchParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}
