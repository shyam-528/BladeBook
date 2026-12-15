"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Clock } from "lucide-react";

import { formatCountdown, formatTimeInZone } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { cn } from "@/lib/utils";

export interface HoldCountdownProps {
  /** Server hold expiry, ISO instant. The server rejects actions after it. */
  expiresAt: string;
  /** Shop zone for the "expires 10:34 AM" label. */
  timeZone: string;
  /** Called once when the countdown reaches zero. */
  onExpire?: () => void;
  className?: string;
}

/**
 * Display-only hold timer (docs/UX-JOURNEYS.md §4.0, §7.2).
 *
 * The remaining time is recalculated from the server expiry on every tick -
 * it is never a decremented guess - and the timer is text, never colour
 * alone. `role="timer"` carries no live announcements; a separate polite
 * status region announces only "1 minute left" and "Hold expired".
 * The server is still the authority: an expired timer never extends a hold.
 */
export function HoldCountdown({ expiresAt, timeZone, onExpire, className }: HoldCountdownProps) {
  const expiryMs = Date.parse(expiresAt);
  const [now, setNow] = useState(() => Date.now());
  const announced = useRef<"none" | "warning" | "expired">("none");
  const [announcement, setAnnouncement] = useState("");
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);

    return () => window.clearInterval(id);
  }, []);

  const remaining = Math.max(0, (Number.isNaN(expiryMs) ? 0 : expiryMs) - now);
  const warning = remaining <= 60_000;

  useEffect(() => {
    if (warning && announced.current === "none") {
      announced.current = "warning";
      setAnnouncement(t("booking.time.holdWarning"));
    }

    if (remaining === 0 && announced.current !== "expired") {
      announced.current = "expired";
      setAnnouncement(t("booking.time.holdExpired"));
      onExpireRef.current?.();
    }
  }, [warning, remaining]);

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-small">
        {warning ? (
          <AlertTriangle aria-hidden="true" className="size-4 shrink-0 text-destructive" />
        ) : (
          <Clock aria-hidden="true" className="size-4 shrink-0" />
        )}
        <span className="font-medium">{t("booking.time.holdTitle")}</span>
        <span
          role="timer"
          aria-label={t("booking.time.holdTimerLabel")}
          className={cn("font-medium tabular-nums", warning && "text-destructive")}
        >
          {formatCountdown(remaining)}
        </span>
        <span className="text-muted-foreground">
          {t("booking.time.holdExpires", {
            time: formatTimeInZone(expiresAt, timeZone),
          })}
        </span>
      </p>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
