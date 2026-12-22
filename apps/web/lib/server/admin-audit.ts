import type { AdminStaffIdentity } from "@/lib/admin/access";
import {
  AUDIT_ACTOR_VALUES,
  AUDIT_PAGE_SIZE,
  auditDetails,
  auditPageInfo,
  auditWindow,
  type AuditDetail,
  type AuditFilters,
  type AuditPageInfo,
} from "@/lib/admin/audit";
import { can } from "@/lib/admin/permissions";
import { isStaffRole, type StaffRole } from "@/lib/admin/roles";
import { listAuditStaff, loadAuditLogRows, type AuditStaffRow } from "@/lib/data/admin-audit";
import { serviceError, type ServiceResult } from "@/lib/server/errors";

/**
 * Audit log services (Phase 6 T8, docs/SPEC.md §2 rule 8, §10; UX §6.7).
 *
 * The actor resolved by `requireAdminArea("audit")` is re-checked against the
 * permission matrix before any row is read; the owner-only RLS policy checks
 * it again in the database.
 *
 * What leaves this module is a deliberately small view: the time, the actor's
 * role and display name, the action code, the entity and an allowlisted,
 * re-validated detail list. Raw `before`/`after` payloads, tokens, full
 * mobiles and message bodies never reach the page.
 */

export type AuditActor = Pick<AdminStaffIdentity, "staffId" | "displayName" | "role">;

/** How an actor is grouped in the list: a staff role or a non-staff source. */
export type AuditActorGroup = StaffRole | "system" | "customer" | "other";

export interface AuditStaffOption {
  id: string;
  displayName: string;
  role: StaffRole | null;
}

export interface AuditEntryView {
  id: number;
  /** UTC ISO instant; the page formats it in Asia/Kolkata. */
  createdAt: string;
  actorGroup: AuditActorGroup | null;
  actorStaffId: string | null;
  /** Joined staff display name, when the actor_staff_id still exists. */
  actorStaffName: string | null;
  action: string;
  entityTable: string | null;
  entityId: string | null;
  details: AuditDetail[];
}

export interface AuditPageView {
  entries: AuditEntryView[];
  pageInfo: AuditPageInfo;
  staff: AuditStaffOption[];
}

function ok<T>(data: T): ServiceResult<T> {
  return { status: "ok", data };
}

function forbidden(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("FORBIDDEN", "Only the owner can read the audit log.", 403),
  };
}

function unavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "BOOKING_UNAVAILABLE",
      "The audit log is unavailable right now. Please try again.",
      503,
    ),
  };
}

function staffRoleOf(row: AuditStaffRow | undefined): StaffRole | null {
  return row !== undefined && isStaffRole(row.roleCode) ? row.roleCode : null;
}

/**
 * The actor group shown in the list. The staff table is authoritative when the
 * id still resolves (a role may have changed since); otherwise the stored
 * actor_role is mapped, and anything unknown stays "other" rather than guessed.
 */
export function auditActorGroup(
  actorRole: string | null,
  staffRole: StaffRole | null,
): AuditActorGroup | null {
  if (staffRole !== null) {
    return staffRole;
  }

  if (actorRole === null || actorRole.trim() === "") {
    return null;
  }

  for (const [group, values] of Object.entries(AUDIT_ACTOR_VALUES) as [
    keyof typeof AUDIT_ACTOR_VALUES,
    readonly string[],
  ][]) {
    if (values.includes(actorRole)) {
      return group;
    }
  }

  return "other";
}

/** One page of the audit log, plus the staff options for the filter. */
export async function loadAuditPage(
  actor: AuditActor,
  filters: AuditFilters,
): Promise<ServiceResult<AuditPageView>> {
  if (!can(actor.role, "audit.view")) {
    return forbidden();
  }

  const window = auditWindow(filters);
  const offset = (filters.page - 1) * AUDIT_PAGE_SIZE;

  const [rowsResult, staffResult] = await Promise.all([
    loadAuditLogRows({
      startsAt: window.startsAt,
      endsAt: window.endsAt,
      actorRoles: filters.actor === "" ? [] : AUDIT_ACTOR_VALUES[filters.actor],
      actorStaffId: filters.staffId === "" ? null : filters.staffId,
      actionPrefix: filters.action === "" ? null : filters.action,
      entityTable: filters.entity === "" ? null : filters.entity,
      offset,
      limit: AUDIT_PAGE_SIZE,
    }),
    listAuditStaff(),
  ]);

  if (rowsResult.status === "error" || staffResult.status === "error") {
    return unavailable();
  }

  const staffById = new Map(staffResult.data.map((row) => [row.id, row] as const));

  return ok({
    entries: rowsResult.data.rows.map((row) => {
      const staff = row.actorStaffId === null ? undefined : staffById.get(row.actorStaffId);

      return {
        id: row.id,
        createdAt: row.createdAt,
        actorGroup: auditActorGroup(row.actorRole, staffRoleOf(staff)),
        actorStaffId: row.actorStaffId,
        actorStaffName: staff?.displayName ?? null,
        action: row.action,
        entityTable: row.entityTable,
        entityId: row.entityId,
        details: auditDetails(row.before, row.after),
      };
    }),
    pageInfo: auditPageInfo(rowsResult.data.total, filters.page),
    staff: staffResult.data.map((row) => ({
      id: row.id,
      displayName: row.displayName,
      role: staffRoleOf(row),
    })),
  });
}
