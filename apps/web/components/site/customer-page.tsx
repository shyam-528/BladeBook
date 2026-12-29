import type { ReactNode } from "react";
import { SkipLink } from "@/components/skip-link";
import { CustomerLanguage } from "@/lib/messages/customer";

/** Public routes and the root fallback screens can render without request-time route data. */
export function CustomerPage({ children }: { children: ReactNode }) {
  return (
    <CustomerLanguage>
      <SkipLink />
      {children}
    </CustomerLanguage>
  );
}
