import { buildCalendarEvent, calendarFileName } from "@/lib/automation/calendar";
import { findAppointmentById, findStaffName, listAppointmentServices } from "@/lib/data/booking";
import { formatPaise } from "@/lib/money";
import { absoluteUrl } from "@/lib/seo";
import { shop } from "@/lib/shop";
import { serviceError, type ServiceResult } from "./errors";
import { verifyManageToken } from "./manage-token";
import { isUuid } from "./validation";

/**
 * The .ics file behind A1's calendar link (Phase 5 T3).
 *
 * Public route, authenticated by the booking's manage token in the query
 * string (the same bearer secret the manage endpoints use, verified against
 * the stored hash in constant time). A wrong token is answered exactly like an
 * unknown id, so the route is not an oracle. Only the active booking's own
 * details are written into the file.
 */

const MAX_TOKEN_LENGTH = 200;

export interface BookingCalendarFile {
  ics: string;
  filename: string;
}

export async function getBookingCalendar(input: {
  id: string;
  token: string;
  now: Date;
}): Promise<ServiceResult<BookingCalendarFile>> {
  if (!isUuid(input.id)) {
    return {
      status: "error",
      error: serviceError("VALIDATION_ERROR", "The booking id must be a uuid.", 400),
    };
  }

  if (input.token.length === 0 || input.token.length > MAX_TOKEN_LENGTH) {
    return bookingNotFound();
  }

  const appointment = await findAppointmentById(input.id);

  if (appointment.status === "error") {
    return {
      status: "error",
      error: serviceError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500),
    };
  }

  if (
    appointment.data === null ||
    !verifyManageToken(input.token, appointment.data.manageTokenHash)
  ) {
    return bookingNotFound();
  }

  const row = appointment.data;

  if (row.status === "cancelled" || row.status === "expired" || row.status === "no_show") {
    return {
      status: "error",
      error: serviceError("BOOKING_NOT_ACTIVE", "This booking is no longer active.", 409),
    };
  }

  const [services, staffName] = await Promise.all([
    listAppointmentServices(row.id),
    findStaffName(row.staffId),
  ]);

  if (services.status === "error") {
    return {
      status: "error",
      error: serviceError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500),
    };
  }

  const serviceNames = services.data.map((line) => line.serviceName);
  const summary =
    serviceNames.length === 0
      ? `Appointment at ${shop.name}`
      : `${serviceNames.join(" + ")} at ${shop.name}`;
  const barber = staffName.status === "ok" ? staffName.data : null;
  const description = [
    `Booking reference: ${row.id}`,
    barber === null ? null : `Barber: ${barber}`,
    `Price: ${formatPaise(row.pricePaise)}`,
    `Manage or cancel: ${absoluteUrl("/my-bookings")}`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

  const ics = buildCalendarEvent({
    uid: `${row.id}@bladebook`,
    startsAt: row.startsAt,
    durationMinutes: row.durationMinutes,
    summary,
    description,
    location: `${shop.name}, ${shop.address}`,
    now: input.now,
  });

  if (ics === null) {
    return {
      status: "error",
      error: serviceError("INTERNAL_ERROR", "The appointment time is invalid.", 500),
    };
  }

  return {
    status: "ok",
    data: { ics, filename: calendarFileName(row.id) },
  };
}

function bookingNotFound(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("BOOKING_NOT_FOUND", "This booking link is invalid.", 404),
  };
}
