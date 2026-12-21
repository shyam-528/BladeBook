"use server";

import { revalidatePath } from "next/cache";
import type { ZodError } from "zod";

import { requireAdminArea } from "@/lib/admin/auth";
import {
  couponInputSchema,
  couponToggleSchema,
  couponUpdateSchema,
  holidayInputSchema,
  recordIdSchema,
  serviceInputSchema,
  serviceToggleSchema,
  serviceUpdateSchema,
  staffServicesSchema,
  staffUpdateSchema,
  timeOffInputSchema,
  workingHoursInputSchema,
  workingHoursToggleSchema,
} from "@/lib/admin/manage-schemas";
import {
  createCoupon,
  createHoliday,
  createService,
  createTimeOff,
  createWorkingHours,
  removeHoliday,
  removeTimeOff,
  removeWorkingHours,
  setCouponActive,
  setServiceActive,
  setStaffServices,
  setWorkingHoursActive,
  updateCoupon,
  updateService,
  updateStaff,
} from "@/lib/server/admin-manage";
import type { ServiceError, ServiceResult } from "@/lib/server/errors";

import type { ManageActionCode, ManageActionState } from "./manage-action-state";

/**
 * Server actions for the Manage admin area (Phase 6 T3).
 *
 * Every action starts with `requireAdminArea("manage")` - the same
 * database-resolved owner guard the pages use - before it reads a form field.
 * The form is then parsed with Zod (rupee text becomes integer paise on the
 * server; a hidden paise field would never be read), and the service
 * re-validates and re-checks the role before any write.
 *
 * Actions return a small serializable state; the client maps its code to a
 * catalogue message. Success revalidates the admin pages (and the public
 * storefront for catalogue changes) so the server-rendered lists refresh.
 */

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value : "";
}

function checkbox(formData: FormData, name: string): boolean {
  return formData.get(name) === "on";
}

function list(formData: FormData, name: string): string[] {
  return formData
    .getAll(name)
    .filter((value): value is string => typeof value === "string" && value !== "");
}

function invalid(error: ZodError): ManageActionState {
  const fieldErrors: Record<string, string> = {};

  for (const issue of error.issues) {
    const key = issue.path.length === 0 ? "form" : issue.path.map(String).join(".");

    if (fieldErrors[key] === undefined) {
      fieldErrors[key] = issue.message;
    }
  }

  return { outcome: "error", code: "validation", fieldErrors };
}

function fromServiceError(error: ServiceError): ManageActionState {
  switch (error.code) {
    case "FORBIDDEN":
      return { outcome: "error", code: "forbidden" };
    case "VALIDATION_ERROR":
      return { outcome: "error", code: "validation" };
    case "DUPLICATE":
      return { outcome: "error", code: "duplicate" };
    case "OVERLAP":
      return { outcome: "error", code: "overlap" };
    case "NOT_FOUND":
      return { outcome: "error", code: "notFound" };
    default:
      return { outcome: "error", code: "unavailable" };
  }
}

function success(
  code: ManageActionCode,
  values?: Record<string, string>,
): ManageActionState {
  return values === undefined
    ? { outcome: "success", code }
    : { outcome: "success", code, values };
}

function revalidateManage(): void {
  revalidatePath("/admin/manage", "layout");
}

/** Storefront and booking read the same catalogue: refresh them too. */
function revalidatePublic(): void {
  revalidatePath("/", "layout");
}

function finish<T>(
  result: ServiceResult<T>,
  code: ManageActionCode,
  map?: (data: T) => Record<string, string> | undefined,
): ManageActionState {
  if (result.status === "error") {
    return fromServiceError(result.error);
  }

  revalidateManage();

  return success(code, map?.(result.data));
}

function finishPublic<T>(
  result: ServiceResult<T>,
  code: ManageActionCode,
  map?: (data: T) => Record<string, string> | undefined,
): ManageActionState {
  const state = finish(result, code, map);

  if (state.outcome === "success") {
    revalidatePublic();
  }

  return state;
}

// ---------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------

export async function saveServiceAction(
  _previous: ManageActionState,
  formData: FormData,
): Promise<ManageActionState> {
  const actor = await requireAdminArea("manage");
  const id = text(formData, "id");
  const raw = {
    name: text(formData, "name"),
    slug: text(formData, "slug"),
    description: text(formData, "description"),
    category: text(formData, "category"),
    priceRupees: text(formData, "priceRupees"),
    durationMinutes: text(formData, "durationMinutes"),
    isPublished: checkbox(formData, "isPublished"),
    isActive: checkbox(formData, "isActive"),
  };

  if (id === "") {
    const parsed = serviceInputSchema.safeParse(raw);

    if (!parsed.success) {
      return invalid(parsed.error);
    }

    return finishPublic(await createService(actor, parsed.data), "created");
  }

  const parsed = serviceUpdateSchema.safeParse({ ...raw, id });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  return finishPublic(await updateService(actor, parsed.data), "saved");
}

export async function setServiceActiveAction(
  _previous: ManageActionState,
  formData: FormData,
): Promise<ManageActionState> {
  const actor = await requireAdminArea("manage");
  const parsed = serviceToggleSchema.safeParse({
    id: text(formData, "id"),
    isActive: text(formData, "isActive") === "true",
  });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  return finishPublic(
    await setServiceActive(actor, parsed.data),
    parsed.data.isActive ? "activated" : "deactivated",
  );
}

// ---------------------------------------------------------------------------
// Staff and skills
// ---------------------------------------------------------------------------

export async function saveStaffAction(
  _previous: ManageActionState,
  formData: FormData,
): Promise<ManageActionState> {
  const actor = await requireAdminArea("manage");
  const parsed = staffUpdateSchema.safeParse({
    id: text(formData, "id"),
    displayName: text(formData, "displayName"),
    title: text(formData, "title"),
    bio: text(formData, "bio"),
    isBookable: checkbox(formData, "isBookable"),
    isActive: checkbox(formData, "isActive"),
  });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  return finishPublic(await updateStaff(actor, parsed.data), "saved");
}

export async function saveStaffServicesAction(
  _previous: ManageActionState,
  formData: FormData,
): Promise<ManageActionState> {
  const actor = await requireAdminArea("manage");
  const parsed = staffServicesSchema.safeParse({
    staffId: text(formData, "staffId"),
    serviceIds: list(formData, "serviceIds"),
  });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  return finishPublic(await setStaffServices(actor, parsed.data), "saved");
}

// ---------------------------------------------------------------------------
// Working hours
// ---------------------------------------------------------------------------

export async function createWorkingHoursAction(
  _previous: ManageActionState,
  formData: FormData,
): Promise<ManageActionState> {
  const actor = await requireAdminArea("manage");
  const parsed = workingHoursInputSchema.safeParse({
    staffId: text(formData, "staffId"),
    weekday: text(formData, "weekday"),
    opensAt: text(formData, "opensAt"),
    closesAt: text(formData, "closesAt"),
  });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  return finishPublic(await createWorkingHours(actor, parsed.data), "created");
}

export async function setWorkingHoursActiveAction(
  _previous: ManageActionState,
  formData: FormData,
): Promise<ManageActionState> {
  const actor = await requireAdminArea("manage");
  const parsed = workingHoursToggleSchema.safeParse({
    id: text(formData, "id"),
    isActive: text(formData, "isActive") === "true",
  });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  return finishPublic(
    await setWorkingHoursActive(actor, parsed.data),
    parsed.data.isActive ? "activated" : "deactivated",
  );
}

export async function deleteWorkingHoursAction(
  _previous: ManageActionState,
  formData: FormData,
): Promise<ManageActionState> {
  const actor = await requireAdminArea("manage");
  const parsed = recordIdSchema.safeParse(text(formData, "id"));

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  return finishPublic(await removeWorkingHours(actor, parsed.data), "deleted");
}

// ---------------------------------------------------------------------------
// Time off
// ---------------------------------------------------------------------------

export async function createTimeOffAction(
  _previous: ManageActionState,
  formData: FormData,
): Promise<ManageActionState> {
  const actor = await requireAdminArea("manage");
  const parsed = timeOffInputSchema.safeParse({
    staffId: text(formData, "staffId"),
    startsAtLocal: text(formData, "startsAtLocal"),
    endsAtLocal: text(formData, "endsAtLocal"),
    reason: text(formData, "reason"),
  });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  return finishPublic(
    await createTimeOff(actor, parsed.data, new Date()),
    "timeOffCreated",
    ({ automation }) => ({
      affected: String(automation.affected),
      offered: String(automation.offered),
      unresolved: String(automation.unresolved),
      ownerAlerts: String(automation.ownerAlerts),
    }),
  );
}

export async function deleteTimeOffAction(
  _previous: ManageActionState,
  formData: FormData,
): Promise<ManageActionState> {
  const actor = await requireAdminArea("manage");
  const parsed = recordIdSchema.safeParse(text(formData, "id"));

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  return finishPublic(await removeTimeOff(actor, parsed.data), "deleted");
}

// ---------------------------------------------------------------------------
// Holidays
// ---------------------------------------------------------------------------

export async function createHolidayAction(
  _previous: ManageActionState,
  formData: FormData,
): Promise<ManageActionState> {
  const actor = await requireAdminArea("manage");
  const parsed = holidayInputSchema.safeParse({
    holidayDate: text(formData, "holidayDate"),
    name: text(formData, "name"),
    isClosed: checkbox(formData, "isClosed"),
    opensAt: text(formData, "opensAt"),
    closesAt: text(formData, "closesAt"),
  });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  return finishPublic(await createHoliday(actor, parsed.data), "created");
}

export async function deleteHolidayAction(
  _previous: ManageActionState,
  formData: FormData,
): Promise<ManageActionState> {
  const actor = await requireAdminArea("manage");
  const parsed = recordIdSchema.safeParse(text(formData, "id"));

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  return finishPublic(await removeHoliday(actor, parsed.data), "deleted");
}

// ---------------------------------------------------------------------------
// Coupons
// ---------------------------------------------------------------------------

function couponRaw(formData: FormData) {
  return {
    code: text(formData, "code"),
    description: text(formData, "description"),
    discountType: text(formData, "discountType"),
    discountValue: text(formData, "discountValue"),
    maxDiscountRupees: text(formData, "maxDiscountRupees"),
    minOrderRupees: text(formData, "minOrderRupees"),
    validFromLocal: text(formData, "validFromLocal"),
    validUntilLocal: text(formData, "validUntilLocal"),
    maxRedemptions: text(formData, "maxRedemptions"),
    isActive: checkbox(formData, "isActive"),
  };
}

export async function saveCouponAction(
  _previous: ManageActionState,
  formData: FormData,
): Promise<ManageActionState> {
  const actor = await requireAdminArea("manage");
  const id = text(formData, "id");
  const raw = couponRaw(formData);

  if (id === "") {
    const parsed = couponInputSchema.safeParse(raw);

    if (!parsed.success) {
      return invalid(parsed.error);
    }

    return finish(await createCoupon(actor, parsed.data), "created");
  }

  const parsed = couponUpdateSchema.safeParse({ ...raw, id });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  return finish(await updateCoupon(actor, parsed.data), "saved");
}

export async function setCouponActiveAction(
  _previous: ManageActionState,
  formData: FormData,
): Promise<ManageActionState> {
  const actor = await requireAdminArea("manage");
  const parsed = couponToggleSchema.safeParse({
    id: text(formData, "id"),
    isActive: text(formData, "isActive") === "true",
  });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  return finish(
    await setCouponActive(actor, parsed.data),
    parsed.data.isActive ? "activated" : "deactivated",
  );
}

