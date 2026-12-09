import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Text input. 16 px text on mobile prevents iOS zoom, and the 44 px minimum
 * height keeps the touch target. Error state uses aria-invalid plus the
 * Oxblood border, never colour alone (the caller supplies error text).
 */
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "flex min-h-touch w-full rounded-lg border border-input bg-background px-3 py-2 text-base text-foreground transition-colors duration-[var(--duration-fast)] placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:outline-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
