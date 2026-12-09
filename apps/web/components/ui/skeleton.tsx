import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Loading placeholder. Always aria-hidden; the surrounding region carries
 * aria-busy="true" and a text status (docs/UX-JOURNEYS.md §7.2).
 */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn("rounded-md bg-ink/10 motion-safe:animate-pulse", className)}
      {...props}
    />
  );
}

export { Skeleton };
