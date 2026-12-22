/**
 * Serializable result of a Money server action.
 *
 * The action never returns raw database or Zod errors: it returns a small code
 * the client maps to a catalogue message plus optional per-field messages.
 */

export const MONEY_ACTION_CODES = [
  "expenseSaved",
  "validation",
  "forbidden",
  "unavailable",
] as const;

export type MoneyActionCode = (typeof MONEY_ACTION_CODES)[number];

export interface MoneyActionState {
  outcome: "idle" | "success" | "error";
  code: MoneyActionCode | null;
  /** Field name -> already-translated message. */
  fieldErrors?: Record<string, string>;
}

export const initialMoneyActionState: MoneyActionState = {
  outcome: "idle",
  code: null,
};
