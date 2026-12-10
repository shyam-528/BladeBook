import type { DataResult } from "@/lib/data/catalogue";
import { getSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Public barber directory reads for the storefront.
 *
 * Everything goes through the anon-key client, so row-level security decides
 * what is visible (supabase/migrations/20261209090800_grants.sql and
 * 20261210090000_security_hardening.sql): the public staff view, published
 * services, active working hours and holidays. Nothing is computed in the
 * browser; this module runs on the server and returns typed rows
 * (docs/SPEC.md §2 rule 2).
 *
 * A failed side read never fabricates data: the affected field is `null`, so
 * the page can show an honest placeholder instead of claiming "no services"
 * or "no working days" when it simply does not know.
 */

export type BarberSkill = {
  id: string;
  name: string;
};

export type WorkingHoursRange = {
  /** "HH:MM" 24-hour shop time, Asia/Kolkata. */
  opensAt: string;
  closesAt: string;
};

export type WorkingDay = {
  /** 0 = Sunday ... 6 = Saturday, as the database stores it. */
  weekday: number;
  /** Ranges for the day, merged when they overlap or touch. */
  ranges: WorkingHoursRange[];
};

export type BarberProfile = {
  id: string;
  displayName: string;
  title: string | null;
  bio: string | null;
  photoUrl: string | null;
  /**
   * Services the barber performs (staff_services joined to published
   * services) in catalogue order. `null` means the read failed and the page
   * must not claim the barber performs none.
   */
  skills: BarberSkill[] | null;
  /** Active working hours per weekday. `null` means the read failed. */
  workingDays: WorkingDay[] | null;
};

export type HolidaySummary = {
  /** ISO date, "YYYY-MM-DD". */
  date: string;
  name: string;
  isClosed: boolean;
};

export type BarberDirectory = {
  barbers: BarberProfile[];
  /**
   * Every shop holiday, in date order. The page filters upcoming closed
   * days in Asia/Kolkata. `null` means the read failed.
   */
  holidays: HolidaySummary[] | null;
};

type StaffRow = {
  id: string;
  display_name: string;
  title: string | null;
  bio: string | null;
  photo_url: string | null;
};

type ServiceRow = {
  id: string;
  name: string;
};

type StaffServiceRow = {
  staff_id: string;
  service_id: string;
};

type WorkingHoursRow = {
  staff_id: string | null;
  weekday: number;
  opens_at: string;
  closes_at: string;
};

type HolidayRow = {
  holiday_date: string;
  name: string;
  is_closed: boolean;
};

/** Keeps "HH:MM" from "09:00" or PostgREST's "09:00:00". */
export function normaliseTime(value: string): string {
  const [hours = "0", minutes = "0"] = value.split(":");

  return `${hours.padStart(2, "0")}:${minutes.slice(0, 2).padStart(2, "0")}`;
}

function timeToMinutes(value: string): number {
  const [hours = "0", minutes = "0"] = normaliseTime(value).split(":");

  return Number.parseInt(hours, 10) * 60 + Number.parseInt(minutes, 10);
}

/**
 * Sorts ranges by opening time and merges overlapping or touching ones, so
 * "09:00-13:00" + "13:00-18:00" reads as one shift and a lunch break stays a
 * gap: "09:00-13:00" + "14:00-18:00".
 */
export function mergeRanges(ranges: WorkingHoursRange[]): WorkingHoursRange[] {
  const sorted = ranges
    .map((range) => ({
      opensAt: normaliseTime(range.opensAt),
      closesAt: normaliseTime(range.closesAt),
    }))
    .sort((a, b) => timeToMinutes(a.opensAt) - timeToMinutes(b.opensAt));

  const merged: WorkingHoursRange[] = [];

  for (const range of sorted) {
    const previous = merged[merged.length - 1];

    if (previous && timeToMinutes(range.opensAt) <= timeToMinutes(previous.closesAt)) {
      if (timeToMinutes(range.closesAt) > timeToMinutes(previous.closesAt)) {
        previous.closesAt = range.closesAt;
      }
    } else {
      merged.push({ ...range });
    }
  }

  return merged;
}

/** Monday-first index, so "Mon, Wed-Sun" reads naturally in the UI. */
export function weekdayOrderIndex(weekday: number): number {
  return (weekday + 6) % 7;
}

/** Groups raw working-hour rows by weekday, merges ranges and sorts Monday first. */
export function groupWorkingDays(
  rows: { weekday: number; opensAt: string; closesAt: string }[],
): WorkingDay[] {
  const byWeekday = new Map<number, WorkingHoursRange[]>();

  for (const row of rows) {
    const ranges = byWeekday.get(row.weekday) ?? [];
    ranges.push({ opensAt: row.opensAt, closesAt: row.closesAt });
    byWeekday.set(row.weekday, ranges);
  }

  return [...byWeekday.entries()]
    .map(([weekday, ranges]) => ({ weekday, ranges: mergeRanges(ranges) }))
    .sort((a, b) => weekdayOrderIndex(a.weekday) - weekdayOrderIndex(b.weekday));
}

/** Active barbers with their services, working days and shop holidays. */
export async function getPublicBarberDirectory(): Promise<DataResult<BarberDirectory>> {
  const client = getSupabaseServerClient();

  if (!client) {
    return { status: "ok", data: { barbers: [], holidays: [] } };
  }

  try {
    const [staffResult, servicesResult, skillsResult, hoursResult, holidaysResult] =
      await Promise.all([
        client
          .from("staff_public")
          .select("id, display_name, title, bio, photo_url")
          .order("sort_order", { ascending: true }),
        client
          .from("services")
          .select("id, name")
          .eq("is_published", true)
          .eq("is_active", true)
          .order("sort_order", { ascending: true }),
        client.from("staff_services").select("staff_id, service_id"),
        client
          .from("working_hours")
          .select("staff_id, weekday, opens_at, closes_at")
          .eq("is_active", true)
          .order("weekday", { ascending: true })
          .order("opens_at", { ascending: true }),
        client
          .from("holidays")
          .select("holiday_date, name, is_closed")
          .order("holiday_date", { ascending: true }),
      ]);

    if (staffResult.error) {
      return { status: "error" };
    }

    const staffRows = (staffResult.data ?? []) as StaffRow[];
    const services = servicesResult.error ? null : ((servicesResult.data ?? []) as ServiceRow[]);
    // Skills need both the mapping rows and the service names; one failure
    // makes the whole list unknown rather than half-true.
    const skillRows =
      services === null || skillsResult.error
        ? null
        : ((skillsResult.data ?? []) as StaffServiceRow[]);
    const hourRows = hoursResult.error ? null : ((hoursResult.data ?? []) as WorkingHoursRow[]);
    const holidayRows = holidaysResult.error ? null : ((holidaysResult.data ?? []) as HolidayRow[]);

    const serviceNames = new Map<string, string>();
    const serviceOrder = new Map<string, number>();

    (services ?? []).forEach((service, index) => {
      serviceNames.set(service.id, service.name);
      serviceOrder.set(service.id, index);
    });

    const skillsByStaff = new Map<string, BarberSkill[]>();

    for (const row of skillRows ?? []) {
      const name = serviceNames.get(row.service_id);

      // A service that is not published and active is not shown publicly.
      if (name === undefined) {
        continue;
      }

      const skills = skillsByStaff.get(row.staff_id) ?? [];
      skills.push({ id: row.service_id, name });
      skillsByStaff.set(row.staff_id, skills);
    }

    for (const skills of skillsByStaff.values()) {
      skills.sort((a, b) => (serviceOrder.get(a.id) ?? 0) - (serviceOrder.get(b.id) ?? 0));
    }

    const hoursByStaff = new Map<
      string,
      { weekday: number; opensAt: string; closesAt: string }[]
    >();

    for (const row of hourRows ?? []) {
      // Shop-wide hours (staff_id null) are not one barber's working days.
      if (row.staff_id === null) {
        continue;
      }

      const rows = hoursByStaff.get(row.staff_id) ?? [];
      rows.push({ weekday: row.weekday, opensAt: row.opens_at, closesAt: row.closes_at });
      hoursByStaff.set(row.staff_id, rows);
    }

    return {
      status: "ok",
      data: {
        barbers: staffRows.map((row) => ({
          id: row.id,
          displayName: row.display_name,
          title: row.title,
          bio: row.bio,
          photoUrl: row.photo_url,
          skills: skillRows === null ? null : (skillsByStaff.get(row.id) ?? []),
          workingDays: hourRows === null ? null : groupWorkingDays(hoursByStaff.get(row.id) ?? []),
        })),
        holidays:
          holidayRows === null
            ? null
            : holidayRows.map((row) => ({
                date: row.holiday_date,
                name: row.name,
                isClosed: row.is_closed,
              })),
      },
    };
  } catch {
    return { status: "error" };
  }
}
