import type { AdminStaffIdentity } from "@/lib/admin/access";
import {
  parseRupeesToPaise,
  splitLocalDateTime,
} from "@/lib/admin/manage";
import {
  couponInputSchema,
  couponToggleSchema,
  couponUpdateSchema,
  holidayInputSchema,
  recordIdSchema,
  serviceToggleSchema,
  serviceUpdateWriteSchema,
  serviceWriteSchema,
  staffServicesSchema,
  staffUpdateSchema,
  timeOffInputSchema,
  workingHoursToggleSchema,
  workingHoursWriteSchema,
  type CouponInput,
  type HolidayInput,
  type ServiceInput,
  type StaffInput,
  type TimeOffInput,
  type WorkingHoursInput,
} from "@/lib/admin/manage-schemas";
import { can } from "@/lib/admin/permissions";
import { SHOP_TIME_ZONE, zonedWallTimeToInstant } from "@/lib/admin/today";
import { insertAuditLog, SETTINGS_DEFAULTS, getBookingSettings } from "@/lib/data/booking";
import {
  deleteHolidayRow,
  deleteTimeOffRow,
  deleteWorkingHoursRow,
  insertCoupon,
  insertHoliday,
  insertService,
  insertTimeOff,
  insertWorkingHours,
  listManageCoupons,
  listManageHolidays,
  listManageServices,
  listManageStaff,
  listManageTimeOff,
  listManageWorkingHours,
  syncStaffServices,
  updateCouponActive,
  updateCouponRow,
  updateServiceActive,
  updateServiceRow,
  updateStaffRow,
  updateWorkingHoursActive,
  type CouponWriteInput,
  type ManageCouponRow,
  type ManageHolidayRow,
  type ManageServiceRow,
  type ManageStaffRow,
  type ManageTimeOffRow,
  type ManageWorkingHoursRow,
} from "@/lib/data/admin-manage";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import {
  runBarberAbsenceAutomation,
  type BarberAbsenceOutcomes,
} from "@/lib/server/operations-automation";

/**
 * Manage services (Phase 6 T3, docs/SPEC.md §10, UX §6.2).
 *
 * Every function takes the actor resolved by `requireAdminArea("manage")` and
 * re-applies the role matrix before touching data - the guard in the server
 * action is the entry check, this is the decision. The database enforces the
 * same rules again (owner-only RLS policies, check constraints, the time-off
 * exclusion constraint).
 *
 * Prices are integer paise here: the rupee text was converted by the schema.
 * A write is audited after it succeeds; the audit row is written with the
 * service role only after this owner check (audit_log has no insert grant for
 * authenticated staff).
 */

export type ManageActor = Pick<AdminStaffIdentity, "staffId" | "displayName" | "role">;

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface ManageServicesView {
  services: ManageServiceRow[];
  /** Shop-wide clean-up buffer (settings); there is no per-service buffer column. */
  bufferMinutes: number;
}

export async function loadManageServices(
  actor: ManageActor,
): Promise<ServiceResult<ManageServicesView>> {
  if (!can(actor.role, "manage.view")) {
    return forbidden();
  }

  const [services, settings] = await Promise.all([listManageServices(), getBookingSettings()]);

  if (services.status === "error") {
    return unavailable();
  }

  return ok({
    services: services.data,
    bufferMinutes:
      settings.status === "ok"
        ? settings.data.cleanupBufferMinutes
        : SETTINGS_DEFAULTS.cleanupBufferMinutes,
  });
}

export interface ManageStaffView {
  staff: ManageStaffRow[];
  services: ManageServiceRow[];
}

export async function loadManageStaff(
  actor: ManageActor,
): Promise<ServiceResult<ManageStaffView>> {
  if (!can(actor.role, "manage.view")) {
    return forbidden();
  }

  const [staff, services] = await Promise.all([listManageStaff(), listManageServices()]);

  if (staff.status === "error" || services.status === "error") {
    return unavailable();
  }

  return ok({ staff: staff.data, services: services.data });
}

export interface ManageHoursView {
  rows: ManageWorkingHoursRow[];
  staff: ManageStaffRow[];
}

export async function loadManageHours(actor: ManageActor): Promise<ServiceResult<ManageHoursView>> {
  if (!can(actor.role, "manage.view")) {
    return forbidden();
  }

  const [rows, staff] = await Promise.all([listManageWorkingHours(), listManageStaff()]);

  if (rows.status === "error" || staff.status === "error") {
    return unavailable();
  }

  return ok({ rows: rows.data, staff: staff.data });
}

export interface ManageTimeOffView {
  rows: ManageTimeOffRow[];
  staff: ManageStaffRow[];
}

export async function loadManageTimeOff(
  actor: ManageActor,
): Promise<ServiceResult<ManageTimeOffView>> {
  if (!can(actor.role, "manage.view")) {
    return forbidden();
  }

  const [rows, staff] = await Promise.all([listManageTimeOff(), listManageStaff()]);

  if (rows.status === "error" || staff.status === "error") {
    return unavailable();
  }

  return ok({ rows: rows.data, staff: staff.data });
}

export interface ManageHolidaysView {
  rows: ManageHolidayRow[];
}

export async function loadManageHolidays(
  actor: ManageActor,
): Promise<ServiceResult<ManageHolidaysView>> {
  if (!can(actor.role, "manage.view")) {
    return forbidden();
  }

  const rows = await listManageHolidays();

  return rows.status === "error" ? unavailable() : ok({ rows: rows.data });
}

export interface ManageCouponsView {
  rows: ManageCouponRow[];
}

export async function loadManageCoupons(
  actor: ManageActor,
): Promise<ServiceResult<ManageCouponsView>> {
  if (!can(actor.role, "manage.view")) {
    return forbidden();
  }

  const rows = await listManageCoupons();

  return rows.status === "error" ? unavailable() : ok({ rows: rows.data });
}

// ---------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------

export async function createService(
  actor: ManageActor,
  input: ServiceInput,
): Promise<ServiceResult<{ id: string }>> {
  if (!can(actor.role, "manage.service.create")) {
    return forbidden();
  }

  const parsed = serviceWriteSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the service details and try again.");
  }

  const written = await insertService(parsed.data);

  if (written.status !== "ok") {
    return writeFailure(written.status, "service");
  }

  await audit(actor, "catalogue.service.create", "services", written.data.id, undefined, {
    name: parsed.data.name,
    slug: parsed.data.slug,
    pricePaise: parsed.data.pricePaise,
    durationMinutes: parsed.data.durationMinutes,
    isPublished: parsed.data.isPublished,
    isActive: parsed.data.isActive,
  });

  return ok(written.data);
}

export async function updateService(
  actor: ManageActor,
  input: ServiceInput & { id: string },
): Promise<ServiceResult<{ id: string }>> {
  if (!can(actor.role, "manage.service.update")) {
    return forbidden();
  }

  const parsed = serviceUpdateWriteSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the service details and try again.");
  }

  const { id, ...fields } = parsed.data;
  const written = await updateServiceRow(id, fields);

  if (written.status !== "ok") {
    return writeFailure(written.status, "service");
  }

  await audit(actor, "catalogue.service.update", "services", id, undefined, {
    name: fields.name,
    slug: fields.slug,
    pricePaise: fields.pricePaise,
    durationMinutes: fields.durationMinutes,
    isPublished: fields.isPublished,
    isActive: fields.isActive,
  });

  return ok(written.data);
}

export async function setServiceActive(
  actor: ManageActor,
  input: { id: string; isActive: boolean },
): Promise<ServiceResult<true>> {
  if (!can(actor.role, "manage.service.toggle")) {
    return forbidden();
  }

  const parsed = serviceToggleSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the service and try again.");
  }

  const written = await updateServiceActive(parsed.data.id, parsed.data.isActive);

  if (written.status !== "ok") {
    return writeFailure(written.status, "service");
  }

  await audit(
    actor,
    parsed.data.isActive ? "catalogue.service.activate" : "catalogue.service.deactivate",
    "services",
    parsed.data.id,
    { isActive: !parsed.data.isActive },
    { isActive: parsed.data.isActive },
  );

  return ok(true);
}

// ---------------------------------------------------------------------------
// Staff and skills
// ---------------------------------------------------------------------------

export async function updateStaff(
  actor: ManageActor,
  input: StaffInput & { id: string },
): Promise<ServiceResult<true>> {
  if (!can(actor.role, "manage.staff.update")) {
    return forbidden();
  }

  const parsed = staffUpdateSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the staff details and try again.");
  }

  const { id, ...fields } = parsed.data;
  const written = await updateStaffRow(id, fields);

  if (written.status !== "ok") {
    return writeFailure(written.status, "staff");
  }

  // Lengths and flags only: the audit log never stores a name or free text.
  await audit(actor, "catalogue.staff.update", "staff", id, undefined, {
    displayNameLength: fields.displayName.length,
    titleLength: fields.title?.length ?? 0,
    isBookable: fields.isBookable,
    isActive: fields.isActive,
  });

  return ok(true);
}

export async function setStaffServices(
  actor: ManageActor,
  input: { staffId: string; serviceIds: string[] },
): Promise<ServiceResult<true>> {
  if (!can(actor.role, "manage.staff_services.update")) {
    return forbidden();
  }

  const parsed = staffServicesSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the chosen services and try again.");
  }

  const written = await syncStaffServices(parsed.data.staffId, parsed.data.serviceIds);

  if (written.status !== "ok") {
    return writeFailure(written.status, "staff");
  }

  await audit(actor, "catalogue.staff_services.update", "staff_services", parsed.data.staffId, undefined, {
    serviceIds: parsed.data.serviceIds,
  });

  return ok(true);
}

// ---------------------------------------------------------------------------
// Working hours
// ---------------------------------------------------------------------------

export async function createWorkingHours(
  actor: ManageActor,
  input: WorkingHoursInput,
): Promise<ServiceResult<{ id: string }>> {
  if (!can(actor.role, "manage.working_hours.create")) {
    return forbidden();
  }

  const parsed = workingHoursWriteSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the day and times and try again.");
  }

  const written = await insertWorkingHours(parsed.data);

  if (written.status !== "ok") {
    return writeFailure(written.status, "hours");
  }

  await audit(actor, "catalogue.working_hours.create", "working_hours", written.data.id, undefined, {
    staffId: parsed.data.staffId,
    weekday: parsed.data.weekday,
    opensAt: parsed.data.opensAt,
    closesAt: parsed.data.closesAt,
  });

  return ok(written.data);
}

export async function setWorkingHoursActive(
  actor: ManageActor,
  input: { id: string; isActive: boolean },
): Promise<ServiceResult<true>> {
  if (!can(actor.role, "manage.working_hours.toggle")) {
    return forbidden();
  }

  const parsed = workingHoursToggleSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the hours row and try again.");
  }

  const written = await updateWorkingHoursActive(parsed.data.id, parsed.data.isActive);

  if (written.status !== "ok") {
    return writeFailure(written.status, "hours");
  }

  await audit(
    actor,
    parsed.data.isActive ? "catalogue.working_hours.activate" : "catalogue.working_hours.deactivate",
    "working_hours",
    parsed.data.id,
    { isActive: !parsed.data.isActive },
    { isActive: parsed.data.isActive },
  );

  return ok(true);
}

export async function removeWorkingHours(
  actor: ManageActor,
  id: string,
): Promise<ServiceResult<true>> {
  if (!can(actor.role, "manage.working_hours.delete")) {
    return forbidden();
  }

  const parsed = recordIdSchema.safeParse(id);

  if (!parsed.success) {
    return validation("Check the hours row and try again.");
  }

  const written = await deleteWorkingHoursRow(parsed.data);

  if (written.status !== "ok") {
    return writeFailure(written.status, "hours");
  }

  await audit(actor, "catalogue.working_hours.delete", "working_hours", parsed.data);

  return ok(true);
}

// ---------------------------------------------------------------------------
// Time off (A10 runs after the row exists)
// ---------------------------------------------------------------------------

export interface TimeOffResult {
  timeOff: ManageTimeOffRow;
  /** What the A10 barber-absence automation could queue. Never fails the insert. */
  automation: BarberAbsenceOutcomes;
}

function localDateTimeToIso(value: string): string | null {
  const parts = splitLocalDateTime(value);

  if (parts === null) {
    return null;
  }

  const instant = zonedWallTimeToInstant(parts.date, parts.time, SHOP_TIME_ZONE);

  return instant === null ? null : new Date(instant).toISOString();
}

export async function createTimeOff(
  actor: ManageActor,
  input: TimeOffInput,
  now: Date = new Date(),
): Promise<ServiceResult<TimeOffResult>> {
  if (!can(actor.role, "manage.time_off.create")) {
    return forbidden();
  }

  const parsed = timeOffInputSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the staff member and the time range and try again.");
  }

  const startsAt = localDateTimeToIso(parsed.data.startsAtLocal);
  const endsAt = localDateTimeToIso(parsed.data.endsAtLocal);

  if (startsAt === null || endsAt === null || Date.parse(endsAt) <= Date.parse(startsAt)) {
    return validation("The end must be after the start.");
  }

  const written = await insertTimeOff({
    staffId: parsed.data.staffId,
    startsAt,
    endsAt,
    reason: parsed.data.reason,
    createdBy: actor.staffId,
  });

  if (written.status !== "ok") {
    return writeFailure(written.status, "timeOff");
  }

  // The reason is free text a staff member typed; audit only its length.
  await audit(actor, "catalogue.time_off.create", "time_off", written.data.id, undefined, {
    staffId: written.data.staffId,
    startsAt: written.data.startsAt,
    endsAt: written.data.endsAt,
    reasonLength: written.data.reason?.length ?? 0,
  });

  // A10 owns the rules (who is affected, what is offered, what stays
  // unresolved). It never throws and is idempotent per absence, so a retry of
  // this action cannot double-send. Its outcomes are reported, not hidden.
  const automation = await runBarberAbsenceAutomation({
    timeOffId: written.data.id,
    staffId: written.data.staffId,
    startsAt: written.data.startsAt,
    endsAt: written.data.endsAt,
    now,
  });

  return ok({ timeOff: written.data, automation });
}

export async function removeTimeOff(
  actor: ManageActor,
  id: string,
): Promise<ServiceResult<true>> {
  if (!can(actor.role, "manage.time_off.delete")) {
    return forbidden();
  }

  const parsed = recordIdSchema.safeParse(id);

  if (!parsed.success) {
    return validation("Check the time-off row and try again.");
  }

  const written = await deleteTimeOffRow(parsed.data);

  if (written.status !== "ok") {
    return writeFailure(written.status, "timeOff");
  }

  await audit(actor, "catalogue.time_off.delete", "time_off", parsed.data);

  return ok(true);
}

// ---------------------------------------------------------------------------
// Holidays
// ---------------------------------------------------------------------------

export async function createHoliday(
  actor: ManageActor,
  input: HolidayInput,
): Promise<ServiceResult<{ id: string }>> {
  if (!can(actor.role, "manage.holiday.create")) {
    return forbidden();
  }

  const parsed = holidayInputSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the date and hours and try again.");
  }

  const written = await insertHoliday({
    holidayDate: parsed.data.holidayDate,
    name: parsed.data.name,
    isClosed: parsed.data.isClosed,
    opensAt: parsed.data.isClosed ? null : parsed.data.opensAt,
    closesAt: parsed.data.isClosed ? null : parsed.data.closesAt,
  });

  if (written.status !== "ok") {
    return writeFailure(written.status, "holiday");
  }

  await audit(actor, "catalogue.holiday.create", "holidays", written.data.id, undefined, {
    holidayDate: parsed.data.holidayDate,
    name: parsed.data.name,
    isClosed: parsed.data.isClosed,
    opensAt: parsed.data.isClosed ? null : parsed.data.opensAt,
    closesAt: parsed.data.isClosed ? null : parsed.data.closesAt,
  });

  return ok(written.data);
}

export async function removeHoliday(
  actor: ManageActor,
  id: string,
): Promise<ServiceResult<true>> {
  if (!can(actor.role, "manage.holiday.delete")) {
    return forbidden();
  }

  const parsed = recordIdSchema.safeParse(id);

  if (!parsed.success) {
    return validation("Check the holiday and try again.");
  }

  const written = await deleteHolidayRow(parsed.data);

  if (written.status !== "ok") {
    return writeFailure(written.status, "holiday");
  }

  await audit(actor, "catalogue.holiday.delete", "holidays", parsed.data);

  return ok(true);
}

// ---------------------------------------------------------------------------
// Coupons
// ---------------------------------------------------------------------------

function couponWriteInput(input: CouponInput): CouponWriteInput | null {
  const discountValue =
    input.discountType === "percent"
      ? Number(input.discountValue)
      : (parseRupeesToPaise(input.discountValue) ?? -1);

  if (discountValue < 1) {
    return null;
  }

  const maxDiscountPaise =
    input.maxDiscountRupees === "" ? null : parseRupeesToPaise(input.maxDiscountRupees);
  const minOrderPaise =
    input.minOrderRupees === "" ? 0 : parseRupeesToPaise(input.minOrderRupees);
  const validFrom = input.validFromLocal === "" ? null : localDateTimeToIso(input.validFromLocal);
  const validUntil =
    input.validUntilLocal === "" ? null : localDateTimeToIso(input.validUntilLocal);

  if (
    maxDiscountPaise === undefined ||
    minOrderPaise === null ||
    (input.validFromLocal !== "" && validFrom === null) ||
    (input.validUntilLocal !== "" && validUntil === null)
  ) {
    return null;
  }

  return {
    code: input.code,
    description: input.description,
    discountType: input.discountType,
    discountValue,
    maxDiscountPaise: input.discountType === "percent" ? maxDiscountPaise : null,
    minOrderPaise,
    validFrom,
    validUntil,
    maxRedemptions: input.maxRedemptions === "" ? null : Number(input.maxRedemptions),
    isActive: input.isActive,
  };
}

export async function createCoupon(
  actor: ManageActor,
  input: CouponInput,
): Promise<ServiceResult<{ id: string }>> {
  if (!can(actor.role, "manage.coupon.create")) {
    return forbidden();
  }

  const parsed = couponInputSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the coupon details and try again.");
  }

  const columns = couponWriteInput(parsed.data);

  if (columns === null) {
    return validation("Check the coupon amounts and dates and try again.");
  }

  const written = await insertCoupon(columns);

  if (written.status !== "ok") {
    return writeFailure(written.status, "coupon");
  }

  await audit(actor, "catalogue.coupon.create", "coupons", written.data.id, undefined, {
    code: columns.code,
    discountType: columns.discountType,
    discountValue: columns.discountValue,
    minOrderPaise: columns.minOrderPaise,
    validUntil: columns.validUntil,
    maxRedemptions: columns.maxRedemptions,
    isActive: columns.isActive,
  });

  return ok(written.data);
}

export async function updateCoupon(
  actor: ManageActor,
  input: CouponInput & { id: string },
): Promise<ServiceResult<{ id: string }>> {
  if (!can(actor.role, "manage.coupon.update")) {
    return forbidden();
  }

  const parsed = couponUpdateSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the coupon details and try again.");
  }

  const { id, ...fields } = parsed.data;
  const columns = couponWriteInput(fields);

  if (columns === null) {
    return validation("Check the coupon amounts and dates and try again.");
  }

  const written = await updateCouponRow(id, columns);

  if (written.status !== "ok") {
    return writeFailure(written.status, "coupon");
  }

  await audit(actor, "catalogue.coupon.update", "coupons", id, undefined, {
    code: columns.code,
    discountType: columns.discountType,
    discountValue: columns.discountValue,
    minOrderPaise: columns.minOrderPaise,
    validUntil: columns.validUntil,
    maxRedemptions: columns.maxRedemptions,
    isActive: columns.isActive,
  });

  return ok(written.data);
}

export async function setCouponActive(
  actor: ManageActor,
  input: { id: string; isActive: boolean },
): Promise<ServiceResult<true>> {
  if (!can(actor.role, "manage.coupon.toggle")) {
    return forbidden();
  }

  const parsed = couponToggleSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the coupon and try again.");
  }

  const written = await updateCouponActive(parsed.data.id, parsed.data.isActive);

  if (written.status !== "ok") {
    return writeFailure(written.status, "coupon");
  }

  await audit(
    actor,
    parsed.data.isActive ? "catalogue.coupon.activate" : "catalogue.coupon.deactivate",
    "coupons",
    parsed.data.id,
    { isActive: !parsed.data.isActive },
    { isActive: parsed.data.isActive },
  );

  return ok(true);
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Best effort, like the rest of the app: a failed audit never undoes a saved change. */
async function audit(
  actor: ManageActor,
  action: string,
  entityTable: string,
  entityId: string,
  before?: unknown,
  after?: unknown,
): Promise<void> {
  await insertAuditLog({
    action,
    entityTable,
    entityId,
    actorRole: `staff_${actor.role}`,
    actorStaffId: actor.staffId,
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
  });
}

type ManageEntity = "service" | "staff" | "hours" | "timeOff" | "holiday" | "coupon";

function writeFailure(outcome: "duplicate" | "overlap" | "not_found" | "error", entity: ManageEntity): ServiceResult<never> {
  if (outcome === "duplicate") {
    return {
      status: "error",
      error: serviceError("DUPLICATE", duplicateMessage(entity), 409),
    };
  }

  if (outcome === "overlap") {
    return {
      status: "error",
      error: serviceError(
        "OVERLAP",
        "This staff member already has time off that overlaps that range.",
        409,
      ),
    };
  }

  if (outcome === "not_found") {
    return {
      status: "error",
      error: serviceError("NOT_FOUND", "That record no longer exists. Reload the page.", 404),
    };
  }

  return unavailable();
}

function duplicateMessage(entity: ManageEntity): string {
  switch (entity) {
    case "service":
      return "Another service already uses that slug.";
    case "hours":
      return "That staff member already has a row for this day starting at the same time.";
    case "coupon":
      return "Another coupon already uses that code.";
    case "holiday":
      return "That date already has a holiday row.";
    default:
      return "That record already exists.";
  }
}

function ok<T>(data: T): ServiceResult<T> {
  return { status: "ok", data };
}

function forbidden(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("FORBIDDEN", "Only the owner can change the catalogue.", 403),
  };
}

function validation(message: string): ServiceResult<never> {
  return { status: "error", error: serviceError("VALIDATION_ERROR", message, 400) };
}

function unavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "BOOKING_UNAVAILABLE",
      "The catalogue is unavailable right now. Please try again.",
      503,
    ),
  };
}
