import { createSupabaseAuthServerClient } from "@/lib/supabase/auth-server";

/**
 * Data layer for the Audit log admin area (Phase 6 T8).
 *
 * Reads run through the signed-in owner's Supabase client: the
 * `audit_log_owner_select` policy is the second line of defence behind the
 * `audit.view` check in lib/server/admin-audit.ts. audit_log is append-only and
 * writable by the service role only; this module never writes.
 *
 * `before`/`after` are fetched because the service derives a curated summary
 * from them, but they never leave the server: the service maps rows to a small
 * safe view.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

export interface AuditLogQuery {
  startsAt: string | null;
  endsAt: string | null;
  /** Stored actor_role values, empty for every actor. */
  actorRoles: readonly string[];
  actorStaffId: string | null;
  actionPrefix: string | null;
  entityTable: string | null;
  /** Zero-based first row. */
  offset: number;
  limit: number;
}

export interface AuditLogRow {
  id: number;
  actorStaffId: string | null;
  actorRole: string | null;
  action: string;
  entityTable: string | null;
  entityId: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
}

export interface AuditLogRowsPage {
  rows: AuditLogRow[];
  /** Exact count matching the filters, across all pages. */
  total: number;
}

type AuditDbRow = {
  id: number;
  actor_staff_id: string | null;
  actor_role: string | null;
  action: string;
  entity_table: string | null;
  entity_id: string | null;
  before: unknown;
  after: unknown;
  created_at: string;
};

/** Escapes LIKE wildcards so an action prefix is matched literally. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

const AUDIT_COLUMNS =
  "id, actor_staff_id, actor_role, action, entity_table, entity_id, before, after, created_at";

/** One page of audit rows, newest first, with the exact filtered count. */
export async function loadAuditLogRows(query: AuditLogQuery): Promise<DataResult<AuditLogRowsPage>> {
  const client = await createSupabaseAuthServerClient();

  if (!client) {
    return FAILED;
  }

  try {
    let request = client
      .from("audit_log")
      .select(AUDIT_COLUMNS, { count: "exact" });

    if (query.startsAt !== null) {
      request = request.gte("created_at", query.startsAt);
    }

    if (query.endsAt !== null) {
      request = request.lt("created_at", query.endsAt);
    }

    if (query.actorRoles.length > 0) {
      request = request.in("actor_role", [...query.actorRoles]);
    }

    if (query.actorStaffId !== null) {
      request = request.eq("actor_staff_id", query.actorStaffId);
    }

    if (query.actionPrefix !== null) {
      request = request.like("action", `${escapeLikePattern(query.actionPrefix)}%`);
    }

    if (query.entityTable !== null) {
      request = request.eq("entity_table", query.entityTable);
    }

    const { data, error, count } = await request
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(query.offset, query.offset + query.limit - 1);

    if (error) {
      return FAILED;
    }

    return ok({
      rows: ((data ?? []) as AuditDbRow[]).map((row) => ({
        id: row.id,
        actorStaffId: row.actor_staff_id,
        actorRole: row.actor_role,
        action: row.action,
        entityTable: row.entity_table,
        entityId: row.entity_id,
        before: row.before,
        after: row.after,
        createdAt: row.created_at,
      })),
      total: typeof count === "number" ? count : 0,
    });
  } catch {
    return FAILED;
  }
}

export interface AuditStaffRow {
  id: string;
  displayName: string;
  roleCode: string | null;
}

type AuditStaffDbRow = {
  id: string;
  display_name: string;
  roles: { code: string } | { code: string }[] | null;
};

/**
 * Every staff row, for the actor filter and for resolving an actor's name.
 * The owner may read all staff (`staff_owner_all`); inactive staff are kept so
 * a historical audit row still shows who it was.
 */
export async function listAuditStaff(): Promise<DataResult<AuditStaffRow[]>> {
  const client = await createSupabaseAuthServerClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("staff")
      .select("id, display_name, roles ( code )")
      .order("display_name", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as AuditStaffDbRow[]).map((row) => ({
        id: row.id,
        displayName: row.display_name,
        roleCode: Array.isArray(row.roles)
          ? (row.roles[0]?.code ?? null)
          : (row.roles?.code ?? null),
      })),
    );
  } catch {
    return FAILED;
  }
}
