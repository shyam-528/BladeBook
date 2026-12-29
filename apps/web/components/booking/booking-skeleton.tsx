"use client";

import { useT } from "@/lib/messages/customer";
import { Skeleton } from "@/components/ui/skeleton";

/** Loading fallback for the server catalogue read behind the booking flow. */
export function BookingSkeleton() {
  const t = useT();
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <p role="status" className="text-small text-muted-foreground">
        {t("booking.loading")}
      </p>
      {[0, 1, 2].map((row) => (
        <Skeleton key={row} className="h-16 rounded-lg" />
      ))}
    </div>
  );
}
