import type { Metadata } from "next";

import { HolidaysSection } from "@/components/admin/manage/holidays-section";
import { ManageLoadError } from "@/components/admin/manage/manage-load-error";
import { requireAdminArea } from "@/lib/admin/auth";
import { t } from "@/lib/messages";
import { loadManageHolidays } from "@/lib/server/admin-manage";

export const metadata: Metadata = {
  title: t("admin.manage.holidays.title"),
};

export const instant = false;

export default async function ManageHolidaysPage() {
  const actor = await requireAdminArea("manage");
  const view = await loadManageHolidays(actor);

  if (view.status === "error") {
    return <ManageLoadError title={t("admin.manage.holidays.title")} />;
  }

  return <HolidaysSection rows={view.data.rows} />;
}
