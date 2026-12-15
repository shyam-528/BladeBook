import { t } from "@/lib/messages";

export interface DevCodeBoxProps {
  /** Development-only code from the API; null in production. */
  code: string | null;
  /**
   * NODE_ENV of the running process. Passed in so the production branch is
   * deterministic and testable - the API already omits the code in
   * production, and this is the second line of defence.
   */
  nodeEnv?: string;
}

/**
 * Clearly marked development box for the OTP. It never renders in
 * production, even if a code were somehow present (docs/UX-JOURNEYS.md §8.2).
 */
export function DevCodeBox({ code, nodeEnv = process.env.NODE_ENV }: DevCodeBoxProps) {
  if (code === null || code === "" || nodeEnv === "production") {
    return null;
  }

  return (
    <div className="rounded-lg border border-dashed border-brass bg-accent px-3 py-2 text-small text-foreground">
      <p className="font-medium">{t("dev.otpTitle")}</p>
      <p>{t("dev.otpBody", { code })}</p>
    </div>
  );
}
