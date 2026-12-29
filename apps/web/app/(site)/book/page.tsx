import { Message } from "@/lib/messages/customer";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { BookingFlow } from "@/components/booking/booking-flow";
import { BookingSkeleton } from "@/components/booking/booking-skeleton";
import { todayKey } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";
import { getServiceCatalogue, getStaffCatalogue } from "@/lib/server/catalogue";

export const metadata: Metadata = pageMetadata({
  title: t("booking.meta.title"),
  description: t("booking.meta.description"),
  path: "/book",
});

/**
 * Fallback zone when the service menu cannot be read. The shop is in India and
 * the app renders every instant in Asia/Kolkata (docs/AGENTS.md), so this is
 * the documented default, not a per-visitor guess.
 */
const FALLBACK_TIME_ZONE = "Asia/Kolkata";

/**
 * Booking page (docs/SPEC.md §9): the customer flow from service to
 * confirmation. Services, staff and the shop time zone are read on the
 * server; the client flow then talks to /api/v1 for availability, holds and
 * the booking itself. Prices and availability are never computed here.
 */
export default function BookPage({ searchParams }: PageProps<"/book">) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-booking flex-1 flex-col gap-6 px-gutter py-8 sm:px-gutter-md sm:py-12"
    >
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {<Message id="booking.title" />}
        </h1>
        <p className="text-body text-muted-foreground">{<Message id="booking.intro" />}</p>
      </header>

      <Suspense fallback={<BookingSkeleton />}>
        <BookingSection searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function BookingSection({
  searchParams,
}: {
  searchParams: PageProps<"/book">["searchParams"];
}) {
  const params = await searchParams;
  // The catalogue read and "today" must happen per request: with Cache
  // Components the shell would otherwise be prerendered with a build-time
  // clock. This is the documented [dynamic] pattern, and this section is
  // already inside the page's Suspense boundary.
  await connection();
  const requested = typeof params.service === "string" ? [params.service] : (params.service ?? []);
  const staffId = typeof params.staff === "string" ? params.staff : undefined;
  const [servicesResult, staffResult] = await Promise.all([
    getServiceCatalogue(),
    getStaffCatalogue(),
  ]);

  const services = servicesResult.status === "ok" ? servicesResult.data.services : [];
  const staff = staffResult.status === "ok" ? staffResult.data.staff : [];
  const timeZone =
    servicesResult.status === "ok" ? servicesResult.data.timeZone : FALLBACK_TIME_ZONE;

  return (
    <BookingFlow
      services={services}
      staff={staff}
      timeZone={timeZone}
      today={todayKey(timeZone)}
      key={JSON.stringify([requested, staffId, params.date, params.repeat])}
      preferredDate={typeof params.date === "string" ? params.date : undefined}
      preselectedServices={requested}
      preferredStaffId={staffId}
      repeat={params.repeat === "1"}
      catalogueError={servicesResult.status === "error" || staffResult.status === "error"}
    />
  );
}
