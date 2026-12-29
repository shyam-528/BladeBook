import { localDateKey } from "@/lib/domain/assignment";
import { listAppointmentServices, type AppointmentRecord } from "@/lib/data/booking";
import { alternativesFor, buildAvailability } from "@/lib/server/availability";
import { loadBookingContext } from "@/lib/server/booking-context";

/**
 * Fresh alternative starts for an appointment that can no longer keep its slot
 * (Phase 3 hold expiry, Phase 4 late payment).
 *
 * Shared by the booking service and the payment settlement so the 409 body and
 * the refund path offer exactly the same times. Best effort: any data failure
 * answers an empty list rather than turning a refund into an error.
 */

const DAY_MS = 86_400_000;

export async function alternativesForAppointment(
  appointment: AppointmentRecord,
  now: Date,
): Promise<{ startsAt: string; staffId: string }[]> {
  const services = await listAppointmentServices(appointment.id);

  if (services.status === "error") {
    return [];
  }

  const serviceId = services.data[0]?.serviceId;

  if (serviceId === undefined) {
    return [];
  }

  const startsAt = new Date(appointment.startsAt);
  const context = await loadBookingContext(
    serviceId,
    new Date(startsAt.getTime() - 2 * DAY_MS),
    new Date(startsAt.getTime() + 2 * DAY_MS),
    { additionalServices: services.data.slice(1).map((line) => line.serviceId) },
  );

  if (context.status === "error") {
    return [];
  }

  const localDate = localDateKey(startsAt, context.data.settings.timeZone);

  if (localDate === null) {
    return [];
  }

  const availability = buildAvailability(
    context.data,
    { service: serviceId, from: localDate, to: localDate, staffId: appointment.staffId },
    now,
  );

  if (availability.status === "error") {
    return [];
  }

  return alternativesFor(availability.data, appointment.staffId, startsAt);
}
