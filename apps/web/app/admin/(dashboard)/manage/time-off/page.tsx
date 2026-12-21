import type { Metadata } from "next";

import { ManageLoadError } from "@/components/admin/manage/manage-load-error";
import { TimeOffSection } from "@/components/admin/manage/time-off-section";
import { requireAdminArea } from "@/lib/admin/auth";
import { t } from "@/lib/messages";
import { loadManageTimeOff } from "@/lib/server/admin-manage";

export const metadata: Metadata = {
  title: t("admin.manage.timeOff.title"),
};

export const instant = false;

export default async function ManageTimeOffPage() {
  const actor = await requireAdminArea("manage");
  const view = await loadManageTimeOff(actor);

  if (view.status === "error") {
    return <ManageLoadError title={t("admin.manage.timeOff.title")} />;
  }

  return <TimeOffSection rows={view.data.rows} staff={view.data.staff} />;
}
