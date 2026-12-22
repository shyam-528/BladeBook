import { createSupabaseAuthServerClient } from "@/lib/supabase/auth-server";

/**
 * Data layer for the read-only Settings admin area (Phase 6 T8).
 *
 * `settings` is configuration, not business data: the owner may read and edit
 * every row (`settings_owner_all`), and other staff may read it
 * (`settings_staff_select`) - the page guard still restricts the screen to the
 * owner. Reads use the signed-in session; the service role is never used here.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

export interface SettingRow {
  key: string;
  /** Parsed JSON value (string, number, boolean or object). */
  value: unknown;
  description: string | null;
  updatedAt: string;
}

type SettingDbRow = {
  key: string;
  value: unknown;
  description: string | null;
  updated_at: string;
};

/** Every settings row, alphabetical by key. */
export async function listSettingRows(): Promise<DataResult<SettingRow[]>> {
  const client = await createSupabaseAuthServerClient();

  if (!client) {
    return { status: "error" };
  }

  try {
    const { data, error } = await client
      .from("settings")
      .select("key, value, description, updated_at")
      .order("key", { ascending: true });

    if (error) {
      return { status: "error" };
    }

    return {
      status: "ok",
      data: ((data ?? []) as SettingDbRow[]).map((row) => ({
        key: row.key,
        value: row.value,
        description: row.description,
        updatedAt: row.updated_at,
      })),
    };
  } catch {
    return { status: "error" };
  }
}
