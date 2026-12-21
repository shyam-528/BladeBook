import { z } from "zod";

import { t } from "@/lib/messages";

import { MAX_CUSTOMER_NOTE_LENGTH } from "./customers";

/**
 * Zod schemas for the Customers forms (docs/UX-JOURNEYS.md §6.3).
 *
 * Used twice, never trusted once: the server action parses the FormData with
 * them (returning field errors to the form), and the service validates the
 * same typed input again before a read or write.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const customerIdSchema = z
  .string()
  .trim()
  .regex(UUID_PATTERN, t("admin.customers.errors.invalidId"));

/** An internal style note; empty text clears the note to null. */
export const customerNoteSchema = z.object({
  customerId: customerIdSchema,
  notes: z
    .string()
    .trim()
    .max(
      MAX_CUSTOMER_NOTE_LENGTH,
      t("admin.customers.errors.noteTooLong", { max: MAX_CUSTOMER_NOTE_LENGTH }),
    )
    .transform((value) => (value === "" ? null : value)),
});
