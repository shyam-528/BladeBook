import { SETTINGS_DEFAULTS, getBookingSettings } from "@/lib/data/booking";
import { getPublishedServices } from "@/lib/data/catalogue";
import { getPublicBarberDirectory } from "@/lib/data/staff";
import { serviceError, type ServiceResult } from "@/lib/server/errors";

/**
 * Public catalogue feeds for the storefront and the booking UI (Phase 3 T6).
 *
 * Read-only and anonymous-safe: both reads go through the anon-key Supabase
 * client, so row-level security decides what is visible (published and active
 * services, the public staff view and its service mappings). Nothing is
 * recomputed from a request: prices and durations are the database's
 * (docs/SPEC.md §2 rule 2).
 *
 * `buffer_minutes` is the shop-wide clean-up buffer that the slot engine adds
 * after a service (SPEC §6). It is returned per service so the booking UI can
 * show an honest "ends around" time without a second request. A settings read
 * failure falls back to the documented default; a service or staff read failure
 * answers 503 rather than pretending the catalogue is empty.
 */

/** Safe for shared caches: the menu changes rarely and is identical for everyone. */
export const CATALOGUE_CACHE_CONTROL =
  "public, max-age=60, s-maxage=300, stale-while-revalidate=600";

export interface CatalogueService {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  category: string | null;
  pricePaise: number;
  durationMinutes: number;
  /** Shop-wide clean-up buffer in minutes, not a per-service override. */
  bufferMinutes: number;
}

export interface ServiceCatalogue {
  services: CatalogueService[];
  /** IANA zone for rendering the times on the client. */
  timeZone: string;
}

export interface StaffMember {
  id: string;
  displayName: string;
  title: string | null;
  bio: string | null;
  photoUrl: string | null;
  /** Published, active services this barber performs. */
  serviceIds: string[];
}

export interface StaffCatalogue {
  staff: StaffMember[];
}

/** Published, active services in display order, with the buffer and time zone. */
export async function getServiceCatalogue(): Promise<ServiceResult<ServiceCatalogue>> {
  const [services, settings] = await Promise.all([getPublishedServices(), getBookingSettings()]);

  if (services.status === "error") {
    return unavailable("The service menu is unavailable right now.");
  }

  const timeZone = settings.status === "ok" ? settings.data.timeZone : SETTINGS_DEFAULTS.timeZone;
  const bufferMinutes =
    settings.status === "ok"
      ? settings.data.cleanupBufferMinutes
      : SETTINGS_DEFAULTS.cleanupBufferMinutes;

  return {
    status: "ok",
    data: {
      services: services.data.map((service) => ({
        id: service.id,
        slug: service.slug,
        name: service.name,
        description: service.description,
        category: service.category,
        pricePaise: service.pricePaise,
        durationMinutes: service.durationMinutes,
        bufferMinutes,
      })),
      timeZone,
    },
  };
}

/** Bookable staff from the public staff view, with their service ids. */
export async function getStaffCatalogue(): Promise<ServiceResult<StaffCatalogue>> {
  const directory = await getPublicBarberDirectory();

  if (directory.status === "error") {
    return unavailable("The barber list is unavailable right now.");
  }

  const staff: StaffMember[] = [];

  for (const barber of directory.data.barbers) {
    // A failed skills read must not be reported as "this barber does nothing".
    if (barber.skills === null) {
      return unavailable("The barber list is unavailable right now.");
    }

    staff.push({
      id: barber.id,
      displayName: barber.displayName,
      title: barber.title,
      bio: barber.bio,
      photoUrl: barber.photoUrl,
      serviceIds: barber.skills.map((skill) => skill.id),
    });
  }

  return { status: "ok", data: { staff } };
}

function unavailable(message: string): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("BOOKING_UNAVAILABLE", message, 503),
  };
}
