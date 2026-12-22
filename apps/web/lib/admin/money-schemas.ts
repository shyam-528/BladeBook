import { z } from "zod";

import { t } from "@/lib/messages";

import { isCalendarDate, MAX_PRICE_RUPEES, parseRupeesToPaise } from "./manage";

/**
 * Zod schemas for the Money forms (docs/UX-JOURNEYS.md §6.5).
 *
 * Used twice, never trusted once: the server action parses the FormData with
 * `expenseInputSchema` (the rupee text becomes integer paise), and the service
 * parses the typed result with `expenseWriteSchema` again before a write. No
 * client-supplied paise is ever read.
 */

/** The longest expense category and note the form accepts. */
export const MAX_EXPENSE_CATEGORY_LENGTH = 80;
export const MAX_EXPENSE_NOTE_LENGTH = 500;

/** Largest expense accepted: the same ₹1 crore cap as catalogue prices. */
export const MAX_EXPENSE_PAISE = MAX_PRICE_RUPEES * 100;

const dateField = z.string().trim().refine(isCalendarDate, t("admin.money.errors.date"));

const categoryField = z
  .string()
  .trim()
  .min(1, t("admin.money.errors.categoryRequired"))
  .max(
    MAX_EXPENSE_CATEGORY_LENGTH,
    t("admin.money.errors.categoryTooLong", { max: MAX_EXPENSE_CATEGORY_LENGTH }),
  );

const noteField = z
  .string()
  .trim()
  .max(
    MAX_EXPENSE_NOTE_LENGTH,
    t("admin.money.errors.noteTooLong", { max: MAX_EXPENSE_NOTE_LENGTH }),
  )
  .transform((value) => (value === "" ? null : value));

const rupeesField = z
  .string()
  .trim()
  .min(1, t("admin.money.errors.amountRequired"))
  .transform((value, ctx) => {
    const paise = parseRupeesToPaise(value);

    if (paise === null || paise <= 0) {
      ctx.addIssue({ code: "custom", message: t("admin.money.errors.amount") });
      return z.NEVER;
    }

    return paise;
  });

/** An expense form: date, category, amount (rupee text) and an optional note. */
export const expenseInputSchema = z
  .object({
    spentOn: dateField,
    category: categoryField,
    amountRupees: rupeesField,
    note: noteField,
  })
  .transform(({ amountRupees, ...rest }) => ({ ...rest, amountPaise: amountRupees }));

export type ExpenseInput = z.infer<typeof expenseInputSchema>;

/** The typed expense the service validates again before inserting. */
export const expenseWriteSchema = z.object({
  spentOn: dateField,
  category: categoryField,
  amountPaise: z
    .number()
    .int(t("admin.money.errors.amount"))
    .positive(t("admin.money.errors.amount"))
    .max(MAX_EXPENSE_PAISE, t("admin.money.errors.amount")),
  note: z
    .string()
    .max(
      MAX_EXPENSE_NOTE_LENGTH,
      t("admin.money.errors.noteTooLong", { max: MAX_EXPENSE_NOTE_LENGTH }),
    )
    .nullable(),
});

export type ExpenseWriteInput = z.infer<typeof expenseWriteSchema>;
