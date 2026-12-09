import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/**
 * Inline message. Destructive alerts default to role="alert" (announced
 * immediately); every other variant defaults to role="status" (polite).
 */
const alertVariants = cva(
  "relative grid w-full gap-1 rounded-lg border px-4 py-3 text-small [&>svg]:size-5 [&>svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "border-border bg-muted text-foreground",
        notice: "border-brass/60 bg-accent text-foreground",
        destructive:
          "border-destructive/40 bg-[color-mix(in_srgb,var(--color-oxblood)_8%,var(--color-cream))] text-destructive",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

type AlertProps = React.ComponentProps<"div"> & VariantProps<typeof alertVariants>;

function Alert({ className, variant, role, ...props }: AlertProps) {
  const resolvedRole = role ?? (variant === "destructive" ? "alert" : "status");

  return (
    <div
      data-slot="alert"
      role={resolvedRole}
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  );
}

function AlertTitle({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p data-slot="alert-title" className={cn("font-medium tracking-tight", className)} {...props} />
  );
}

function AlertDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn("text-small text-balance opacity-90", className)}
      {...props}
    />
  );
}

export { Alert, AlertTitle, AlertDescription, alertVariants };
