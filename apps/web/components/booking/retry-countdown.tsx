"use client";

import { useEffect, useState } from "react";
import { Timer } from "lucide-react";
import { formatCountdown } from "@/lib/datetime";
import { useT } from "@/lib/messages/customer";

export function RetryCountdown({ retryAt }: { retryAt: number }) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="flex items-center gap-2 rounded-md bg-[#f8f1ea] px-3 py-2 text-small text-[#684626]">
      <Timer aria-hidden className="size-5 shrink-0" />
      <span role="status">{t("booking.time.retryWait")}</span>
      <strong
        role="timer"
        aria-label={t("booking.time.retryLabel")}
        className="ml-auto shrink-0 whitespace-nowrap tabular-nums"
      >
        {formatCountdown(retryAt - now)}
      </strong>
    </div>
  );
}
