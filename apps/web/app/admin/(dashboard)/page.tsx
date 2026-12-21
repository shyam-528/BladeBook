import type { Metadata } from "next";

import { TodayBoard } from "@/components/admin/today/today-board";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { requireAdminArea } from "@/lib/admin/auth";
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
 */
export default async function AdminTodayPage() {
  const actor = await requireAdminArea("today");
  const board = await loadTodayBoard(actor, new Date());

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

  return <TodayBoard board={board.data} />;
}
