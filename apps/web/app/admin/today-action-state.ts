/**
 * Shared state for the Today server actions.
 *
 * Kept outside the "use server" module: a client component can only import
 * server references from such a module, so an initial state object or a plain
 * type would arrive as a proxy instead of the real value.
 *
 * The state never carries raw database errors or personal data: a code is
 * mapped to a catalogue message by the client, and only short display values
 * (a name, a formatted time) travel with it.
 */

export type TodayActionCode =
  | "status_updated"
  | "status_already"
  | "booking_created"
  | "walkin_updated"
  | "walkin_already"
  | "queue_empty"
  | "forbidden"
  | "invalid_transition"
  | "too_early"
  | "slot_taken"
  | "validation"
  | "not_found"
  | "unavailable";

export interface TodayActionState {
  outcome: "idle" | "success" | "error";
  code: TodayActionCode | null;
  values?: Record<string, string>;
}

export const initialTodayActionState: TodayActionState = { outcome: "idle", code: null };
