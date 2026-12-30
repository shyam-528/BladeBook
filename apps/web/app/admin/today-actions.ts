"use server";

import { refresh, revalidatePath } from "next/cache";

import { requireAdminArea } from "@/lib/admin/auth";
import { isAppointmentAction, isWalkinAction, SHOP_TIME_ZONE } from "@/lib/admin/today";
import { formatTimeInZone } from "@/lib/datetime";
import {
  changeAppointmentStatus,
  collectPayment,
  createPhoneBooking,
  manageWalkin,
} from "@/lib/server/admin-today";
import type { ServiceError } from "@/lib/server/errors";

import type { TodayActionCode, TodayActionState } from "./today-action-state";

/**
 * Server actions for the Today screen.
 *
 * Every action starts with `requireAdminArea("today")`: the same database-
 * resolved role guard the page uses. A form field is never trusted for who the
 * actor is, and the services re-check the capability per appointment or queue
 * row (a barber cannot act on another barber's chair, the front desk only can
 * book and manage walk-ins).
 *
 * Actions return a small serializable state; the client maps its code to a
 * catalogue message. Success revalidates /admin so the server-rendered board
 * refreshes in the same roundtrip.
 */

function errorState(code: TodayActionCode, values?: Record<string, string>): TodayActionState {
  return values === undefined ? { outcome: "error", code } : { outcome: "error", code, values };
}

function successState(code: TodayActionCode, values?: Record<string, string>): TodayActionState {
  return values === undefined ? { outcome: "success", code } : { outcome: "success", code, values };
}

function fromServiceError(error: ServiceError): TodayActionState {
  switch (error.code) {
    case "FORBIDDEN":
      return errorState("forbidden");
    case "INVALID_TRANSITION":
    case "QUEUE_INVALID_TRANSITION":
      return errorState("invalid_transition");
    case "TOO_EARLY": {
      const notBefore = (error.details as { notBefore?: unknown } | undefined)?.notBefore;
      const time = typeof notBefore === "string" ? formatTimeInZone(notBefore, SHOP_TIME_ZONE) : "";

      return time === "" ? errorState("too_early") : errorState("too_early", { time });
    }
    case "SLOT_TAKEN":
      return errorState("slot_taken");
    case "SERVICE_NOT_FOUND":
    case "STAFF_NOT_FOUND":
    case "VALIDATION_ERROR":
      return errorState("validation");
    case "APPOINTMENT_NOT_FOUND":
    case "QUEUE_ENTRY_NOT_FOUND":
      return errorState("not_found");
    case "QUEUE_EMPTY":
      return errorState("queue_empty");
    default:
      return errorState("unavailable");
  }
}

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value : "";
}

function optionalText(formData: FormData, name: string): string | undefined {
  const value = text(formData, name).trim();

  return value === "" ? undefined : value;
}

/** Re-reads the day board without a full page reload (the toolbar Refresh). */
export async function refreshTodayAction(): Promise<void> {
  await requireAdminArea("today");
  refresh();
}

/** Check-in, start, complete or no-show for one appointment. */
export async function appointmentStatusAction(
  _previous: TodayActionState,
  formData: FormData,
): Promise<TodayActionState> {
  const actor = await requireAdminArea("today");
  const appointmentId = text(formData, "appointmentId");
  const action = formData.get("action");

  if (appointmentId === "" || !isAppointmentAction(action)) {
    return errorState("validation");
  }

  const result = await changeAppointmentStatus(actor, { appointmentId, action });

  if (result.status === "error") {
    return fromServiceError(result.error);
  }

  revalidatePath("/admin");

  return successState(result.data.outcome === "already" ? "status_already" : "status_updated");
}

/** A desk booking taken by phone (or in person) for an identified customer. */
export async function phoneBookingAction(
  _previous: TodayActionState,
  formData: FormData,
): Promise<TodayActionState> {
  const actor = await requireAdminArea("today");
  const staffId = optionalText(formData, "staffId");

  const result = await createPhoneBooking(actor, {
    fullName: text(formData, "fullName"),
    mobile: text(formData, "mobile"),
    serviceId: text(formData, "serviceId"),
    ...(staffId === undefined ? {} : { staffId }),
    date: text(formData, "date"),
    time: text(formData, "time"),
    consentBookingMessages: formData.get("consentBookingMessages") === "on",
    // One key per dialog submission: a double submit reuses it and the
    // service returns the first booking instead of taking the chair twice.
    idempotencyKey: text(formData, "idempotencyKey"),
  });

  if (result.status === "error") {
    return fromServiceError(result.error);
  }

  revalidatePath("/admin");

  return successState("booking_created", {
    name: result.data.customerName,
    time: formatTimeInZone(result.data.startsAt, SHOP_TIME_ZONE),
  });
}

/** Call next, start, complete, remove or no-show a walk-in. */
export async function walkinAction(
  _previous: TodayActionState,
  formData: FormData,
): Promise<TodayActionState> {
  const actor = await requireAdminArea("today");
  const action = formData.get("action");
  const entryId = optionalText(formData, "entryId");
  const staffId = optionalText(formData, "staffId");

  if (!isWalkinAction(action)) {
    return errorState("validation");
  }

  const result = await manageWalkin(actor, {
    action,
    ...(entryId === undefined ? {} : { entryId }),
    ...(staffId === undefined ? {} : { staffId }),
  });

  if (result.status === "error") {
    return fromServiceError(result.error);
  }

  revalidatePath("/admin");

  return successState(result.data.outcome === "already" ? "walkin_already" : "walkin_updated");
}

export async function collectPaymentAction(_: unknown, formData: FormData) {
  const actor = await requireAdminArea("today");
  const outcome = await collectPayment(actor, {
    appointmentId: text(formData, "appointmentId"),
    method: text(formData, "method"),
    expectedPaise: Number(text(formData, "expectedPaise")),
  });
  if (outcome === "recorded" || outcome === "already" || outcome === "review") {
    revalidatePath("/admin");
    revalidatePath("/admin/money");
  }
  return outcome;
}
