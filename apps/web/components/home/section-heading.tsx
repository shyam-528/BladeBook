import type { ReactNode } from "react";
import Link from "next/link";

/** Section title row shared by the home sections (h2 + optional action). */
export function SectionHeading({
  id,
  title,
  action,
}: {
  id: string;
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h2 id={id} className="font-heading text-h2 text-foreground">
        {title}
      </h2>
      {action}
    </div>
  );
}

/** Quiet text link with a 44 px touch target, e.g. "See all services". */
export function SectionActionLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-touch items-center text-small font-medium text-foreground underline underline-offset-4 hover:decoration-2"
    >
      {children}
    </Link>
  );
}
