/**
 * Serializable result of a Customers server action.
 *
 * The action never returns raw database or Zod errors: it returns a small code
 * the client maps to a catalogue message, optional per-field messages and, for
 * an allowed reveal only, the raw mobile.
 */

export const CUSTOMER_ACTION_CODES = [
  "noteSaved",
  "mobileRevealed",
  "validation",
  "forbidden",
  "notFound",
  "unavailable",
] as const;

export type CustomerActionCode = (typeof CUSTOMER_ACTION_CODES)[number];

export interface CustomerActionState {
  outcome: "idle" | "success" | "error";
  code: CustomerActionCode | null;
  /** Field name -> already-translated message. */
  fieldErrors?: Record<string, string>;
  /** Present only after a successful, audited reveal. */
  revealedMobile?: string;
}

export const initialCustomerActionState: CustomerActionState = {
  outcome: "idle",
  code: null,
};
