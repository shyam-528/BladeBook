"use client";

import { useEffect, useState } from "react";

/**
 * 30-second resend cooldown for OTP requests (docs/UX-JOURNEYS.md §4.3).
 * Returns the seconds left and a function that restarts the cooldown.
 * Display only: the API's own rate limit is the real protection.
 */
export function useResendCooldown(seconds = 30): [number, () => void] {
  const [until, setUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (until === null) {
      return;
    }

    const id = window.setInterval(() => setNow(Date.now()), 1000);

    return () => window.clearInterval(id);
  }, [until]);

  const start = () => {
    setNow(Date.now());
    setUntil(Date.now() + seconds * 1000);
  };

  const remaining = until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));

  return [remaining, start];
}
