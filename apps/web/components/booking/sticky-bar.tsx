import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Bottom action bar for the booking flow (docs/UX-JOURNEYS.md §4, A2).
 *
 * Sticky inside the page instead of fixed: it follows the content, never
 * covers the focused field, and replaces the storefront's mobile bottom bar
 * (which the site chrome hides on /book). Actions are 44 px+ targets.
 */
export function StickyBar({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "visit-sticky sticky bottom-0 z-30 -mx-gutter mt-4 border-t border-border bg-background px-gutter py-3 sm:-mx-gutter-md sm:px-gutter-md",
        className,
      )}
    >
      {children}
    </div>
  );
}
