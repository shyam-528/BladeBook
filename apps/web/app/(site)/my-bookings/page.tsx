import { VisitLayout } from "@/components/booking/visit-layout";
import type { Metadata } from "next";

import { MyBookings } from "@/components/account/my-bookings";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: t("myBookings.meta.title"),
  description: t("myBookings.meta.description"),
  path: "/my-bookings",
});

export default function MyBookingsPage() {
  return (
    <VisitLayout history>
      <MyBookings />
    </VisitLayout>
  );
}
