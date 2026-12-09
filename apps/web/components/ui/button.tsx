import * as React from "react";
import { Slot } from "radix-ui";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/**
 * Button variants follow the palette contrast rules (docs/SPEC.md §9):
 * Ink text on Brass, Cream text on Ink or Oxblood.
 * Every size keeps a 44 px minimum touch target; the default is 48 px.
 */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-label font-medium transition-colors duration-[var(--duration-fast)] ease-standard focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "border border-ink bg-primary text-primary-foreground hover:bg-brass/90 active:bg-brass",
        secondary:
          "border border-ink bg-secondary text-secondary-foreground hover:bg-ink/90 active:bg-ink",
        outline: "border border-ink bg-transparent text-foreground hover:bg-muted",
        ghost: "border border-transparent bg-transparent text-foreground hover:bg-muted",
        destructive:
          "border border-oxblood bg-destructive text-destructive-foreground hover:bg-oxblood/90 active:bg-oxblood",
        link: "text-foreground underline underline-offset-4 hover:decoration-2",
      },
      size: {
        default: "min-h-touch-lg px-5 py-3",
        sm: "min-h-touch px-4 py-2 text-small",
        lg: "min-h-14 px-6 py-3 text-body",
        icon: "size-touch p-0",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  },
);

type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    /** Render the child element (for example a link) with the button styles. */
    asChild?: boolean;
  };

function Button({ className, variant, size, asChild = false, type, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...(asChild ? {} : { type: type ?? "button" })}
      {...props}
    />
  );
}

export { Button, buttonVariants };
export type { ButtonProps };
