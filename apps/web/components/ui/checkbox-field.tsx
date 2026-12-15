import type { InputHTMLAttributes, ReactNode } from "react";
import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

type CheckboxFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className"> & {
  /** Visible label, always shown (docs/UX-JOURNEYS.md §7.1). */
  label: ReactNode;
  /** Optional hint under the label. */
  hint?: ReactNode;
  className?: string;
};

/**
 * A real checkbox with a visible, styled box.
 *
 * The input itself is visually hidden (still focusable and announced) so the
 * whole 44 px row is the target and the focus ring lands on the visible box.
 * Controlled only: the tick is drawn from `checked`.
 */
function CheckboxField({ label, hint, id, className, ...props }: CheckboxFieldProps) {
  return (
    <label
      htmlFor={id}
      className={cn("flex min-h-touch cursor-pointer items-start gap-3 py-2", className)}
    >
      <input id={id} type="checkbox" className="peer sr-only" {...props} />
      <span
        aria-hidden="true"
        className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-sm border border-input bg-background peer-checked:border-ink peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:opacity-50"
      >
        {props.checked ? <Check className="size-4 text-primary-foreground" /> : null}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-small text-foreground">{label}</span>
        {hint ? <span className="text-caption text-muted-foreground">{hint}</span> : null}
      </span>
    </label>
  );
}

export { CheckboxField };
export type { CheckboxFieldProps };
