"use client";

import { useT } from "@/lib/messages/customer";

/**
 * First focusable element on every page: jumps to <main id="main-content">
 * (WCAG 2.1 AA, docs/UX-JOURNEYS.md §7.1). Rendered before each route group.
 */
export function SkipLink() {
  const t = useT();
  return (
    <a
      href="#main-content"
      className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:rounded-lg focus:bg-background focus:px-4 focus:py-2 focus:text-label focus:text-foreground"
    >
      {t("common.skipToContent")}
    </a>
  );
}
