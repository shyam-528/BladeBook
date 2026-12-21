import type { Metadata } from "next";

import { HoursSection } from "@/components/admin/manage/hours-section";
import { ManageLoadError } from "@/components/admin/manage/manage-load-error";
import { requireAdminArea } from "@/lib/admin/auth";
import { t } from "@/lib/messages";
import { loadManageHours } from "@/lib/server/admin-manage";

export const metadata: Metadata = {
  title: t("admin.manage.hours.title"),
};

export const instant = false;

export default async function ManageHoursPage() {
  const actor = await requireAdminArea("manage");
  const view = await loadManageHours(actor);

  if (view.status === "error") {
    return <ManageLoadError title={t("admin.manage.hours.title")} />;
  }

  return <HoursSection rows={view.data.rows} staff={view.data.staff} />;
}
