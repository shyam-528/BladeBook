"use client";

import { useEffect, useState } from "react";

import { apiGet } from "@/lib/api-client";
import { formatTimeInZone } from "@/lib/datetime";
import { useLanguage, useT } from "@/lib/messages/customer";
import type { QueueDisplayResponse } from "@/lib/server/queue";

/**
 * Shop display board (docs/UX-JOURNEYS.md §5.2): ticket numbers and barber
 * display names only - no customer name, mobile, service note or price ever
 * reaches this screen. It polls every 30 s and, when a poll fails, hides the
 * old positions instead of showing them as current.
 */
export function QueueDisplay() {
  const language = useLanguage();
  const t = useT();
  const [data, setData] = useState<QueueDisplayResponse | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    void apiGet<QueueDisplayResponse>("/api/v1/queue/display", {
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) {
        return;
      }

      if (result.ok) {
        setData(result.data);
        setState("ok");
      } else {
        setData(null);
        setState("error");
      }
    });

    const id = window.setInterval(() => setRefreshKey((key) => key + 1), 30_000);

    return () => {
      controller.abort();
      window.clearInterval(id);
    };
  }, [refreshKey]);

  return (
    <div
      data-surface="dark"
      className="flex min-h-[60vh] flex-col gap-8 rounded-lg bg-ink px-5 py-8 text-cream sm:px-8 sm:py-12"
    >
      {state === "loading" ? (
        <p role="status" className="text-h2">
          {t("queue.display.loading")}
        </p>
      ) : state === "error" || data === null ? (
        <p role="alert" className="text-h2">
          {t("queue.display.error")}
        </p>
      ) : (
        <>
          <section aria-labelledby="now-serving-heading" className="flex flex-col gap-3">
            <h2
              id="now-serving-heading"
              className="text-label tracking-[0.2em] text-brass uppercase"
            >
              {t("queue.display.nowServing")}
            </h2>
            {data.nowServing.length === 0 ? (
              <p className="text-h2 font-heading">{t("queue.display.empty")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {data.nowServing.map((row) => (
                  <li
                    key={`${row.ticket}-${row.staffName ?? "barber"}`}
                    className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-brass/50 px-4 py-3"
                  >
                    <span className="font-heading text-display tabular-nums">{row.ticket}</span>
                    <span className="text-h3">
                      {row.staffName ?? t("queue.display.barberFallback")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="next-heading" className="flex flex-col gap-3">
            <h2 id="next-heading" className="text-label tracking-[0.2em] text-brass uppercase">
              {t("queue.display.next")}
            </h2>
            {data.nextTickets.length === 0 ? (
              <p className="text-h3 opacity-80">{t("queue.display.empty")}</p>
            ) : (
              <ul className="flex flex-wrap gap-3">
                {data.nextTickets.map((ticket) => (
                  <li key={ticket} className="font-heading text-h1 tabular-nums opacity-90">
                    {ticket}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <footer className="flex flex-wrap items-baseline justify-between gap-2 border-t border-cream/20 pt-4 text-small opacity-80">
            <p>
              {data.estimatedWaitMinutes === null
                ? t("queue.display.estimateUnknown")
                : t("queue.display.estimate", { minutes: data.estimatedWaitMinutes })}
            </p>
            <p>
              {t("queue.display.updated", {
                time: formatTimeInZone(data.updatedAt, "Asia/Kolkata", language),
              })}
            </p>
          </footer>
        </>
      )}
    </div>
  );
}
