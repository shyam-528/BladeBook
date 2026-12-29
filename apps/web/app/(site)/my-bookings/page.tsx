import { Message } from "@/lib/messages/customer";
import type { Metadata } from "next";

import { MyBookings } from "@/components/account/my-bookings";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: t("myBookings.meta.title"),
  description: t("myBookings.meta.description"),
  path: "/my-bookings",
});

/**
 * My bookings (docs/SPEC.md §9): sign in with the mobile number, then see
 * upcoming and past visits, reschedule or cancel, and manage message
 * preferences. Everything after sign-in is fetched by the client from
 * /api/v1/me, authenticated by the short-lived session token.
 */
export default function MyBookingsPage() {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-booking flex-1 flex-col gap-6 px-gutter py-8 sm:px-gutter-md sm:py-12"
    >
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {<Message id="myBookings.title" />}
        </h1>
        <p className="text-body text-muted-foreground">{<Message id="myBookings.intro" />}</p>
      </header>

      <MyBookings />
    </main>
  );
}
