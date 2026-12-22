"use server";

import { revalidatePath } from "next/cache";
import type { ZodError } from "zod";

import { requireAdminArea } from "@/lib/admin/auth";
import { expenseInputSchema } from "@/lib/admin/money-schemas";
import { createExpense } from "@/lib/server/admin-money";
import type { ServiceError } from "@/lib/server/errors";

import type { MoneyActionState } from "./money-action-state";

/**
 * Server actions for the Money area (Phase 6 T6).
 *
 * Every action starts with `requireAdminArea("money")` - the same
 * database-resolved role guard the pages use - before it reads a form field.
 * The form is then parsed with Zod (rupee text becomes integer paise on the
 * server) and the service re-validates and re-checks the role before any write.
 *
 * There is deliberately no action that changes a payment status: a payment is
 * only confirmed by a signature-verified webhook (docs/SPEC.md §2 rule 6).
 */

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value : "";
}

function invalid(error: ZodError): MoneyActionState {
  const fieldErrors: Record<string, string> = {};

  for (const issue of error.issues) {
    const key = issue.path.length === 0 ? "form" : issue.path.map(String).join(".");

    if (fieldErrors[key] === undefined) {
      fieldErrors[key] = issue.message;
    }
  }

  return { outcome: "error", code: "validation", fieldErrors };
}

function fromServiceError(error: ServiceError): MoneyActionState {
  switch (error.code) {
    case "FORBIDDEN":
      return { outcome: "error", code: "forbidden" };
    case "VALIDATION_ERROR":
      return { outcome: "error", code: "validation" };
    default:
      return { outcome: "error", code: "unavailable" };
  }
}

/** Records one expense for the owner, then refreshes the Money screens. */
export async function createExpenseAction(
  _previous: MoneyActionState,
  formData: FormData,
): Promise<MoneyActionState> {
  const actor = await requireAdminArea("money");
  const parsed = expenseInputSchema.safeParse({
    spentOn: text(formData, "spentOn"),
    category: text(formData, "category"),
    amountRupees: text(formData, "amountRupees"),
    note: text(formData, "note"),
  });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  const result = await createExpense(actor, parsed.data);

  if (result.status === "error") {
    return fromServiceError(result.error);
  }

  revalidatePath("/admin/money");

  return { outcome: "success", code: "expenseSaved" };
}
