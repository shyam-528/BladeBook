import { cn } from "@/lib/utils";

export interface DevPlaceholderProps {
  /** Literal label, e.g. "[DEV PLACEHOLDER: logo]". */
  label: string;
  /**
   * NODE_ENV of the running process. Passed in so the placeholder gate is
   * deterministic and both branches can be unit-tested (SPEC §2 rule 3).
   */
  nodeEnv: string | undefined;
  className?: string;
}

/**
 * Clearly labelled stand-in for content the shop has not supplied yet
 * (docs/UX-JOURNEYS.md §8.2). It never renders in production and never
 * pretends to be real content.
 */
export function DevPlaceholder({ label, nodeEnv, className }: DevPlaceholderProps) {
  if (nodeEnv === "production") {
    return null;
  }

  return (
    <span
      title={label}
      className={cn(
        "inline-flex w-fit items-center justify-center rounded-sm border border-dashed border-muted-foreground/60 px-2 py-1 text-caption text-muted-foreground",
        className,
      )}
    >
      {label}
    </span>
  );
}
