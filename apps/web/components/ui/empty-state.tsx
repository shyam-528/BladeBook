import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type EmptyStateProps = {
  title: string;
  description?: string;
  /** A button or link, provided by the caller so this stays a server component. */
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
};

/**
 * Empty state: short heading, one sentence and one clear action. Never
 * renders fake rows or placeholder data (docs/UX-JOURNEYS.md §1.6).
 * role="status" politely announces it when it replaces a loading region.
 */
function EmptyState({ title, description, action, icon, className }: EmptyStateProps) {
  return (
    <div
      role="status"
      data-slot="empty-state"
      className={cn(
        "flex flex-col items-center gap-3 rounded-lg border border-dashed border-border bg-muted px-6 py-10 text-center",
        className,
      )}
    >
      {icon ? (
        <div aria-hidden="true" className="text-muted-foreground">
          {icon}
        </div>
      ) : null}
      <h2 className="font-heading text-h3 text-foreground">{title}</h2>
      {description ? (
        <p className="max-w-prose text-small text-muted-foreground">{description}</p>
      ) : null}
      {action ? <div className="pt-2">{action}</div> : null}
    </div>
  );
}

export { EmptyState };
export type { EmptyStateProps };
