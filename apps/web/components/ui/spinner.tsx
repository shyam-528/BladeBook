"use client";

import * as React from "react";
import { LoaderCircle } from "lucide-react";

import { cn } from "@/lib/utils";
import { useT } from "@/lib/messages/customer";

type SpinnerProps = React.ComponentProps<"span"> & {
  /** Announced to assistive technology. Pass "" when visible text already says it. */
  label?: string;
};

/**
 * Inline loading indicator. The icon is decorative; the label is announced
 * once through role="status".
 */
function Spinner({ className, label, ...props }: SpinnerProps) {
  const t = useT();
  const resolvedLabel = label ?? t("common.loading");
  const announced = resolvedLabel.length > 0;

  return (
    <span
      data-slot="spinner"
      role={announced ? "status" : undefined}
      className={cn("inline-flex items-center gap-2 text-small text-muted-foreground", className)}
      {...props}
    >
      <LoaderCircle aria-hidden="true" className="size-5 motion-safe:animate-spin" />
      {announced ? <span className="sr-only">{resolvedLabel}</span> : null}
    </span>
  );
}

export { Spinner };
