/**
 * Serializable result of an Automations server action.
 *
 * The action never returns raw database or Zod errors: it returns a small code
 * the client maps to a catalogue message, optional values for that message and
 * per-field messages for the form.
 */

export const AUTOMATION_ACTION_CODES = [
  "enabled",
  "disabled",
  "timingSaved",
  "testSent",
  "validation",
  "notFound",
  "forbidden",
  "unavailable",
  "noContact",
  "channelUnavailable",
  "sendFailed",
] as const;

export type AutomationActionCode = (typeof AUTOMATION_ACTION_CODES)[number];

export interface AutomationActionState {
  outcome: "idle" | "success" | "error";
  code: AutomationActionCode | null;
  /** Values for the message placeholders (masked recipient, channel, reason). */
  values?: Record<string, string>;
  /** Field name -> already-translated message. */
  fieldErrors?: Record<string, string>;
}

export const initialAutomationActionState: AutomationActionState = {
  outcome: "idle",
  code: null,
};
