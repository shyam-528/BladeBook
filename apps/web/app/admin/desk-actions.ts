"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdminArea } from "@/lib/admin/auth";
import { changeBookingAtDesk, deskMoveOptions } from "@/lib/server/bookings";
import type { ServiceError } from "@/lib/server/errors";

const selection = z.object({
  id: z.uuid(),
  expectedStart: z.iso.datetime({ offset: true }),
  staffId: z.uuid(),
});
const change = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("cancel") }),
  z.object({ kind: z.literal("reschedule"), startsAt: z.iso.datetime({ offset: true }) }),
]);

function failure(error: ServiceError) {
  switch (error.code) {
    case "FORBIDDEN":
      return "forbidden";
    case "RESCHEDULE_WINDOW_CLOSED":
    case "CANCEL_WINDOW_CLOSED":
      return "window";
    case "SLOT_TAKEN":
      return "taken";
    case "VALIDATION_ERROR":
      return "invalid";
    case "INVALID_TRANSITION":
    case "BOOKING_NOT_FOUND":
    case "BOOKING_NOT_RESCHEDULABLE":
    case "BOOKING_NOT_CANCELLABLE":
      return "stale";
    default:
      return "unavailable";
  }
}

export async function moveOptionsAction(input: unknown, date: string) {
  const actor = await requireAdminArea("today");
  const row = selection.safeParse(input);
  if (!row.success || !z.iso.date().safeParse(date).success) return { error: "invalid" } as const;
  const result = await deskMoveOptions(actor, row.data, date);
  if (result.status === "error") return { error: failure(result.error) } as const;
  return { slots: result.data } as const;
}

export async function changeAtDeskAction(input: unknown, request: unknown) {
  const actor = await requireAdminArea("today");
  const row = selection.safeParse(input);
  const edit = change.safeParse(request);
  if (!row.success || !edit.success) return { error: "invalid" } as const;
  const result = await changeBookingAtDesk(actor, row.data, edit.data);
  if (result.status === "error") return { error: failure(result.error) } as const;
  revalidatePath("/admin");
  return { success: result.data } as const;
}
