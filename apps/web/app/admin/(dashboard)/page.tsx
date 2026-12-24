import type { Metadata } from "next";

import { SystemHealthCard } from "@/components/admin/today/system-health";
import { TodayBoard } from "@/components/admin/today/today-board";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { requireAdminArea } from "@/lib/admin/auth";
import { loadSystemHealthForAdmin } from "@/lib/data/system-health";
import { t } from "@/lib/messages";
import { loadTodayBoard } from "@/lib/server/admin-today";

export const metadata: Metadata = {
  title: t("admin.today.title"),
};

export const instant = false;

/**
 * Today (docs/UX-JOURNEYS.md §6.1): the day timeline per barber, walk-ins and
 * phone bookings. The guard resolves the role from the database; the service
 * then limits what is read and offered (a barber only sees their own chair).
 *
 * Below it, A26's System health card for the owner: the failed outbox rows and
 * webhooks of the last 48 h. It is read through the owner's session (RLS), so
 * only the owner sees it; other roles get no card instead of an empty one.
 */
export default async function AdminTodayPage({ searchParams }: PageProps<"/admin">) {
  const actor = await requireAdminArea("today");
  const { date } = await searchParams;
  const board = await loadTodayBoard(
    actor,
    new Date(),
    typeof date === "string" ? date : undefined,
  );

  if (board.status === "error") {
    return (
      <div className="flex flex-col gap-6">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("admin.today.title")}
        </h1>
        <ErrorState
          title={t("admin.today.errorTitle")}
          description={t("admin.today.errorDescription")}
          action={
            <Button asChild variant="outline">
              <a href="/admin">{t("admin.today.retry")}</a>
            </Button>
          }
        />
      </div>
    );
  }

  const health = actor.role === "owner" ? await loadSystemHealthForAdmin(new Date()) : null;

  return (
    <div className="flex flex-col gap-6">
      <TodayBoard board={board.data} />
      {actor.role === "owner" ? <SystemHealthCard health={health} /> : null}
    </div>
  );
}
