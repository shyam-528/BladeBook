import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

/** Developer decisions for Phase 3, used when a settings row is missing. */
export const SECURITY_SETTINGS_DEFAULTS = {
  bookingRateLimitPerHour: 10,
} as const;

export interface SecuritySettings {
  bookingRateLimitPerHour: number;
}

type SettingRow = { key: string; value: unknown };

function numberSetting(settings: Map<string, unknown>, key: string, fallback: number): number {
  const value = settings.get(key);

  return typeof value === "number" && Number.isFinite(value) && value >= 1 ? value : fallback;
}

/** Rate-limit settings with the Phase 3 defaults for missing rows. */
export async function getSecuritySettings(): Promise<DataResult<SecuritySettings>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("settings")
      .select("key, value")
      .in("key", ["booking_rate_limit_per_hour"]);

    if (error) {
      return FAILED;
    }

    const settings = new Map(((data ?? []) as SettingRow[]).map((row) => [row.key, row.value]));

    return ok({
      bookingRateLimitPerHour: numberSetting(
        settings,
        "booking_rate_limit_per_hour",
        SECURITY_SETTINGS_DEFAULTS.bookingRateLimitPerHour,
      ),
    });
  } catch {
    return FAILED;
  }
}

/** Attempts recorded for one action and bucket since `sinceIso`. */
export async function countRecentRateLimitEvents(
  action: string,
  bucketKey: string,
  sinceIso: string,
): Promise<DataResult<number>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { count, error } = await admin
      .from("rate_limit_events")
      .select("id", { count: "exact", head: true })
      .eq("action", action)
      .eq("bucket_key", bucketKey)
      .gte("created_at", sinceIso);

    return error ? FAILED : ok(count ?? 0);
  } catch {
    return FAILED;
  }
}

/** Read just the event that must expire before another booking attempt is allowed. */
export async function bookingRetryEvent(
  action: string,
  bucketKey: string,
  sinceIso: string,
  offset: number,
): Promise<string | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  try {
    const { data, error } = await admin
      .from("rate_limit_events")
      .select("created_at")
      .eq("action", action)
      .eq("bucket_key", bucketKey)
      .gte("created_at", sinceIso)
      .order("created_at", { ascending: true })
      .range(offset, offset)
      .maybeSingle();

    return error ? null : (data?.created_at ?? null);
  } catch {
    // Missing timing information must never turn a rejected request into a success.
    return null;
  }
}

export async function recordRateLimitEvent(
  action: string,
  bucketKey: string,
): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { error } = await admin
      .from("rate_limit_events")
      .insert({ action, bucket_key: bucketKey });

    return error ? FAILED : ok(true);
  } catch {
    return FAILED;
  }
}
