"use client";

import { useEffect, useState } from "react";
import { Clock3 } from "lucide-react";
import { shop } from "@/lib/shop";
import { apiGet, type ApiResult } from "@/lib/api-client";
import type { NextAvailability } from "@/lib/server/availability";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { useT, useLanguage } from "@/lib/messages/customer";

export function useOpening(ids: readonly string[], staffId?: string | null) {
  const params = new URLSearchParams();
  if (ids[0]) params.set("service", ids[0]);
  if (ids.length > 1) params.set("extra", ids.slice(1).join(","));
  if (staffId && ids.length) params.set("staff", staffId);
  const query = params.toString();
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{
    query: string;
    attempt: number;
    result: ApiResult<NextAvailability>;
  } | null>(null);

  useEffect(() => {
    if (!query) return;
    let controller: AbortController | undefined;
    async function refresh() {
      if (document.hidden) return;
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      const result = await apiGet<NextAvailability>("/api/v1/availability/next?" + query, {
        signal,
        cache: "no-store",
      });
      if (!signal.aborted) setResponse({ query, attempt, result });
    }
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [query, attempt]);

  const result = response?.query === query && response.attempt === attempt ? response.result : null;
  return {
    data: result?.ok ? result.data : null,
    error: result && !result.ok ? result.code : null,
    retry: () => setAttempt((value) => value + 1),
  };
}

export function OpeningText({ opening }: { opening: ReturnType<typeof useOpening> }) {
  const t = useT();
  const language = useLanguage();
  const { data, error, retry } = opening;
  if (error)
    return (
      <span>
        {t(
          error === "SERVICE_NOT_FOUND" || error === "STAFF_NOT_FOUND"
            ? "selection.changed"
            : "selection.failed",
        )}{" "}
        <button type="button" className="underline underline-offset-4" onClick={retry}>
          {t("common.retry")}
        </button>
      </span>
    );
  if (!data) return <span>{t("selection.checking")}</span>;
  if (!data.eligibleStaffIds.length) return <span>{t("selection.noBarber")}</span>;
  if (!data.next)
    return (
      <span>
        {t("selection.noTimes")}{" "}
        <a className="underline underline-offset-4" href={shop.phoneHref}>
          {t("site.actions.callShop")}
        </a>
      </span>
    );
  const at = data.next.startsAt;
  return (
    <time dateTime={at}>
      {t("selection.next", {
        date: formatDateInZone(at, data.timeZone, language),
        time: formatTimeInZone(at, data.timeZone, language),
      })}
    </time>
  );
}

export function NextOpening({ serviceId, staffId }: { serviceId: string; staffId?: string }) {
  const opening = useOpening([serviceId], staffId);
  return (
    <div className="flex min-h-5 items-start gap-2 text-small font-medium text-[#68481c]">
      <Clock3 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <OpeningText opening={opening} />
    </div>
  );
}
