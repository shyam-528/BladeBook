import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * OTP and rate-limit data layer (Phase 3 T3).
 *
 * `otp_codes` and `rate_limit_events` are service-role only (RLS on, no
 * policies), so every call here uses the server-only admin client. Codes are
 * stored hashed; this layer never sees a raw code except through the hash the
 * caller computed.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

/** Developer decisions for Phase 3, used when a settings row is missing. */
export const SECURITY_SETTINGS_DEFAULTS = {
  otpTtlMinutes: 5,
  otpMaxAttempts: 5,
  otpRateLimitPerHour: 3,
  bookingRateLimitPerHour: 10,
} as const;

export interface SecuritySettings {
  otpTtlMinutes: number;
  otpMaxAttempts: number;
  otpRateLimitPerHour: number;
  bookingRateLimitPerHour: number;
}

type SettingRow = { key: string; value: unknown };

function numberSetting(settings: Map<string, unknown>, key: string, fallback: number): number {
  const value = settings.get(key);

  return typeof value === "number" && Number.isFinite(value) && value >= 1 ? value : fallback;
}

/** OTP and rate-limit settings with the Phase 3 defaults for missing rows. */
export async function getSecuritySettings(): Promise<DataResult<SecuritySettings>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("settings")
      .select("key, value")
      .in("key", [
        "otp_ttl_minutes",
        "otp_max_attempts",
        "otp_rate_limit_per_hour",
        "booking_rate_limit_per_hour",
      ]);

    if (error) {
      return FAILED;
    }

    const settings = new Map(((data ?? []) as SettingRow[]).map((row) => [row.key, row.value]));

    return ok({
      otpTtlMinutes: numberSetting(
        settings,
        "otp_ttl_minutes",
        SECURITY_SETTINGS_DEFAULTS.otpTtlMinutes,
      ),
      otpMaxAttempts: numberSetting(
        settings,
        "otp_max_attempts",
        SECURITY_SETTINGS_DEFAULTS.otpMaxAttempts,
      ),
      otpRateLimitPerHour: numberSetting(
        settings,
        "otp_rate_limit_per_hour",
        SECURITY_SETTINGS_DEFAULTS.otpRateLimitPerHour,
      ),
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

export interface OtpCodeRecord {
  id: string;
  mobile: string;
  codeHash: string;
  expiresAt: string;
  attempts: number;
  maxAttempts: number;
  consumedAt: string | null;
  createdAt: string;
}

type OtpCodeRow = {
  id: string;
  mobile: string;
  code_hash: string;
  expires_at: string;
  attempts: number;
  max_attempts: number;
  consumed_at: string | null;
  created_at: string;
};

/** OTP requests for one mobile since `sinceIso` (rate-limit window). */
export async function countRecentOtpRequests(
  mobile: string,
  sinceIso: string,
): Promise<DataResult<number>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { count, error } = await admin
      .from("otp_codes")
      .select("id", { count: "exact", head: true })
      .eq("mobile", mobile)
      .gte("created_at", sinceIso);

    return error ? FAILED : ok(count ?? 0);
  } catch {
    return FAILED;
  }
}

/** OTP requests from one IP since `sinceIso` (rate-limit window). */
export async function countRecentOtpRequestsByIp(
  ip: string,
  sinceIso: string,
): Promise<DataResult<number>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { count, error } = await admin
      .from("otp_codes")
      .select("id", { count: "exact", head: true })
      .eq("ip", ip)
      .gte("created_at", sinceIso);

    return error ? FAILED : ok(count ?? 0);
  } catch {
    return FAILED;
  }
}

/** A new code replaces earlier unused ones for the same mobile and purpose. */
export async function invalidateActiveOtps(
  mobile: string,
  purpose: string,
  nowIso: string,
): Promise<DataResult<number>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("otp_codes")
      .update({ consumed_at: nowIso })
      .eq("mobile", mobile)
      .eq("purpose", purpose)
      .is("consumed_at", null)
      .select("id");

    return error ? FAILED : ok(((data ?? []) as { id: string }[]).length);
  } catch {
    return FAILED;
  }
}

export interface InsertOtpInput {
  mobile: string;
  codeHash: string;
  purpose: string;
  expiresAt: string;
  maxAttempts: number;
  ip: string | null;
}

export async function insertOtpCode(input: InsertOtpInput): Promise<DataResult<string>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("otp_codes")
      .insert({
        mobile: input.mobile,
        code_hash: input.codeHash,
        purpose: input.purpose,
        expires_at: input.expiresAt,
        max_attempts: input.maxAttempts,
        ip: input.ip,
      })
      .select("id")
      .single();

    return error ? FAILED : ok((data as { id: string }).id);
  } catch {
    return FAILED;
  }
}

/** Latest unconsumed code for a mobile, expired or not, so callers can say why. */
export async function findLatestActiveOtp(
  mobile: string,
  purpose: string,
): Promise<DataResult<OtpCodeRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("otp_codes")
      .select("id, mobile, code_hash, expires_at, attempts, max_attempts, consumed_at, created_at")
      .eq("mobile", mobile)
      .eq("purpose", purpose)
      .is("consumed_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const row = data as OtpCodeRow;

    return ok({
      id: row.id,
      mobile: row.mobile,
      codeHash: row.code_hash,
      expiresAt: row.expires_at,
      attempts: row.attempts,
      maxAttempts: row.max_attempts,
      consumedAt: row.consumed_at,
      createdAt: row.created_at,
    });
  } catch {
    return FAILED;
  }
}

/**
 * Marks the code used. The filters repeat the validity checks, so two
 * concurrent confirms cannot both consume the same code.
 */
export async function markOtpConsumed(
  id: string,
  maxAttempts: number,
  nowIso: string,
): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("otp_codes")
      .update({ consumed_at: nowIso })
      .eq("id", id)
      .is("consumed_at", null)
      .gt("expires_at", nowIso)
      .lt("attempts", maxAttempts)
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
  } catch {
    return FAILED;
  }
}

/** Counts one wrong attempt. Optimistic on `attemptsSeen` to avoid lost updates. */
export async function incrementOtpAttempts(
  id: string,
  attemptsSeen: number,
): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("otp_codes")
      .update({ attempts: attemptsSeen + 1 })
      .eq("id", id)
      .eq("attempts", attemptsSeen)
      .is("consumed_at", null)
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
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
