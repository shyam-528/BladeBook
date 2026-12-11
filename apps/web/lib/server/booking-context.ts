import {
  findPublishedService,
  getBookingSettings,
  listBookableStaff,
  listBusyAppointments,
  listHolidays,
  listStaffServices,
  listTimeOff,
  listWorkingHours,
  type BookingSettings,
  type BusyAppointmentRecord,
  type HolidayRecord,
  type ServiceRecord,
  type StaffRecord,
  type StaffServiceRecord,
  type TimeOffRecord,
  type WorkingHoursRecord,
} from "@/lib/data/booking";
import { BOOKING_UNAVAILABLE_MESSAGE, serviceError, type ServiceResult } from "@/lib/server/errors";

/**
 * Everything one availability or hold request needs, loaded once from the
 * database. The instant range only needs to be wide enough to cover the days
 * being generated; callers pad it by a day on each side.
 */
export interface BookingContext {
  service: ServiceRecord;
  settings: BookingSettings;
  staff: StaffRecord[];
  staffServices: StaffServiceRecord[];
  workingHours: WorkingHoursRecord[];
  holidays: HolidayRecord[];
  timeOff: TimeOffRecord[];
  busy: BusyAppointmentRecord[];
}

export interface BookingContextOptions {
  /** Leave this appointment out of the busy intervals (rescheduling it). */
  excludeAppointmentId?: string;
}

export async function loadBookingContext(
  serviceRef: string,
  rangeStart: Date,
  rangeEnd: Date,
  options: BookingContextOptions = {},
): Promise<ServiceResult<BookingContext>> {
  const service = await findPublishedService(serviceRef);

  if (service.status === "error") {
    return unavailable();
  }

  if (service.data === null) {
    return {
      status: "error",
      error: serviceError("SERVICE_NOT_FOUND", "This service is not available for booking.", 404),
    };
  }

  const fromIso = rangeStart.toISOString();
  const toIso = rangeEnd.toISOString();

  const [settings, staff, staffServices, workingHours, holidays, timeOff, busy] = await Promise.all(
    [
      getBookingSettings(),
      listBookableStaff(),
      listStaffServices(),
      listWorkingHours(),
      listHolidays(),
      listTimeOff(fromIso, toIso),
      listBusyAppointments(fromIso, toIso, options.excludeAppointmentId),
    ],
  );

  if (
    settings.status === "error" ||
    staff.status === "error" ||
    staffServices.status === "error" ||
    workingHours.status === "error" ||
    holidays.status === "error" ||
    timeOff.status === "error" ||
    busy.status === "error"
  ) {
    return unavailable();
  }

  return {
    status: "ok",
    data: {
      service: service.data,
      settings: settings.data,
      staff: staff.data,
      staffServices: staffServices.data,
      workingHours: workingHours.data,
      holidays: holidays.data,
      timeOff: timeOff.data,
      busy: busy.data,
    },
  };
}

function unavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("BOOKING_UNAVAILABLE", BOOKING_UNAVAILABLE_MESSAGE, 503),
  };
}
