import { getSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Public catalogue reads for the storefront.
 *
 * Everything here goes through the anon-key client, so row-level security
 * decides what is visible: published services and the public staff view
 * (supabase/migrations/20261209090800_grants.sql). Prices and durations are
 * read as the database stores them and only formatted for display - never
 * recomputed in the browser (docs/SPEC.md §2 rule 2).
 *
 * When the Supabase environment is not configured, the read returns an empty
 * list so the UI can show its empty state instead of crashing.
 */

/** A read that either succeeded (possibly with no rows) or failed. */
export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

export type ServiceSummary = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  /** Owner-configured grouping label, or null when the service has no category. */
  category: string | null;
  /** Integer paise, exactly as stored on the server. */
  pricePaise: number;
  durationMinutes: number;
};

export type BarberSummary = {
  id: string;
  displayName: string;
  title: string | null;
};

type ServiceRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  category: string | null;
  price_paise: number;
  duration_minutes: number;
};

type BarberRow = {
  id: string;
  display_name: string;
  title: string | null;
};

function toServiceSummary(row: ServiceRow): ServiceSummary {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    category: row.category,
    pricePaise: row.price_paise,
    durationMinutes: row.duration_minutes,
  };
}

function toBarberSummary(row: BarberRow): BarberSummary {
  return {
    id: row.id,
    displayName: row.display_name,
    title: row.title,
  };
}

/** Published, active services in display order. */
export async function getPublishedServices(
  options: {
    limit?: number;
  } = {},
): Promise<DataResult<ServiceSummary[]>> {
  const client = getSupabaseServerClient();

  if (!client) {
    return { status: "ok", data: [] };
  }

  try {
    const query = client
      .from("services")
      .select("id, slug, name, description, category, price_paise, duration_minutes")
      .eq("is_published", true)
      .eq("is_active", true)
      .order("sort_order", { ascending: true });

    const { data, error } =
      options.limit === undefined ? await query : await query.limit(options.limit);

    if (error) {
      return { status: "error" };
    }

    return { status: "ok", data: ((data ?? []) as ServiceRow[]).map(toServiceSummary) };
  } catch {
    return { status: "error" };
  }
}

/** Active barbers from the public staff view, in display order. */
export async function getPublicBarbers(): Promise<DataResult<BarberSummary[]>> {
  const client = getSupabaseServerClient();

  if (!client) {
    return { status: "ok", data: [] };
  }

  try {
    const { data, error } = await client
      .from("staff_public")
      .select("id, display_name, title")
      .order("sort_order", { ascending: true });

    if (error) {
      return { status: "error" };
    }

    return { status: "ok", data: ((data ?? []) as BarberRow[]).map(toBarberSummary) };
  } catch {
    return { status: "error" };
  }
}
