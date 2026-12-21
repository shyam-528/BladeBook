"use server";

import { revalidatePath } from "next/cache";
import type { ZodError } from "zod";

import { requireAdminArea } from "@/lib/admin/auth";
import { customerIdSchema, customerNoteSchema } from "@/lib/admin/customers-schemas";
import { revealCustomerMobile, saveCustomerNotes } from "@/lib/server/admin-customers";
import type { ServiceError } from "@/lib/server/errors";

import type { CustomerActionState } from "./customers-action-state";

/**
 * Server actions for the Customers area (Phase 6 T4).
 *
 * Every action starts with `requireAdminArea("customers")` - the same
 * database-resolved role guard the pages use - before it reads a form field.
 * The form is then parsed with Zod and the service re-validates and re-checks
 * the role before any read or write. The mobile reveal is audited by the
 * service; the raw number is only ever returned in a successful reveal state.
 */

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value : "";
}

function invalid(error: ZodError): CustomerActionState {
  const fieldErrors: Record<string, string> = {};

  for (const issue of error.issues) {
    const key = issue.path.length === 0 ? "form" : issue.path.map(String).join(".");

    if (fieldErrors[key] === undefined) {
      fieldErrors[key] = issue.message;
    }
  }

  return { outcome: "error", code: "validation", fieldErrors };
}

function fromServiceError(error: ServiceError): CustomerActionState {
  switch (error.code) {
    case "FORBIDDEN":
      return { outcome: "error", code: "forbidden" };
    case "VALIDATION_ERROR":
      return { outcome: "error", code: "validation" };
    case "NOT_FOUND":
      return { outcome: "error", code: "notFound" };
    default:
      return { outcome: "error", code: "unavailable" };
  }
}

/** Shows the full mobile once, for the front desk, after the audited check. */
export async function revealCustomerMobileAction(
  _previous: CustomerActionState,
  formData: FormData,
): Promise<CustomerActionState> {
  const actor = await requireAdminArea("customers");
  const parsed = customerIdSchema.safeParse(text(formData, "customerId"));

  if (!parsed.success) {
    return {
      outcome: "error",
      code: "validation",
      fieldErrors: { customerId: parsed.error.issues[0]?.message ?? "" },
    };
  }

  const result = await revealCustomerMobile(actor, parsed.data);

  if (result.status === "error") {
    return fromServiceError(result.error);
  }

  return {
    outcome: "success",
    code: "mobileRevealed",
    revealedMobile: result.data.mobile,
  };
}

/** Creates, edits or clears the owner's internal style note. */
export async function saveCustomerNoteAction(
  _previous: CustomerActionState,
  formData: FormData,
): Promise<CustomerActionState> {
  const actor = await requireAdminArea("customers");
  const parsed = customerNoteSchema.safeParse({
    customerId: text(formData, "customerId"),
    notes: text(formData, "notes"),
  });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  const result = await saveCustomerNotes(actor, parsed.data);

  if (result.status === "error") {
    return fromServiceError(result.error);
  }

  revalidatePath("/admin/customers");
  revalidatePath(`/admin/customers/${parsed.data.customerId}`);

  return { outcome: "success", code: "noteSaved" };
}
