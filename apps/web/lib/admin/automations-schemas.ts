import { z } from "zod";

import { t } from "@/lib/messages";

/**
 * Zod schemas for the Automations forms (docs/UX-JOURNEYS.md §6.4).
 *
 * Used twice, never trusted once: the server action parses the FormData with
 * the "form" schema (text in, typed out, returning field errors to the form),
 * and the service validates the typed input again with the write schema before
 * a write. The exact timing bounds depend on the rule and are checked by the
 * service against the loaded row.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const automationRuleIdSchema = z
  .string()
  .trim()
  .regex(UUID_PATTERN, t("admin.automations.errors.invalidRule"));

/** A hidden field is either "true" or "false"; a missing value is an error, not false. */
const booleanText = z
  .enum(["true", "false"], { error: t("admin.automations.errors.toggle") })
  .transform((value) => value === "true");

/** Integer minutes as text. */
const minuteText = z
  .string()
  .trim()
  .regex(/^-?\d+$/, t("admin.automations.errors.timingNumber"))
  .transform(Number)
  .refine((value) => Number.isInteger(value), t("admin.automations.errors.timingNumber"));

// Form schemas: what the browser sends.
export const automationToggleFormSchema = z.object({
  id: automationRuleIdSchema,
  isEnabled: booleanText,
});

export const automationTimingFormSchema = z.object({
  id: automationRuleIdSchema,
  offsetMinutes: minuteText,
});

// Write schemas: what the service re-validates before touching the database.
export const automationToggleSchema = z.object({
  id: automationRuleIdSchema,
  isEnabled: z.boolean(),
});

export const automationTimingSchema = z.object({
  id: automationRuleIdSchema,
  offsetMinutes: z.number().int(),
});

export const automationTestSendSchema = z.object({
  ruleId: automationRuleIdSchema,
});

export type AutomationToggleInput = z.infer<typeof automationToggleSchema>;
export type AutomationTimingInput = z.infer<typeof automationTimingSchema>;
