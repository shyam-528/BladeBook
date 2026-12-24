/**
 * Serializable result of a Manage server action.
 *
 * The action never returns raw database or Zod errors: it returns a small code
 * the client maps to a catalogue message, optional values for that message and
 * per-field messages for the form.
 */

export const MANAGE_ACTION_CODES = [
  "created",
  "saved",
  "deleted",
  "activated",
  "deactivated",
  "timeOffCreated",
  "validation",
  "duplicate",
  "stock",
  "overlap",
  "notFound",
  "forbidden",
  "unavailable",
] as const;

export type ManageActionCode = (typeof MANAGE_ACTION_CODES)[number];

export interface ManageActionState {
  outcome: "idle" | "success" | "error";
  code: ManageActionCode | null;
  /** Values for the message placeholders (for example the A10 counts). */
  values?: Record<string, string>;
  /** Field name -> already-translated message. */
  fieldErrors?: Record<string, string>;
}

export const initialManageActionState: ManageActionState = { outcome: "idle", code: null };
