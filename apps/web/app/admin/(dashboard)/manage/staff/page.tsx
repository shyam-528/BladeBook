import type { Metadata } from "next";

import { ManageLoadError } from "@/components/admin/manage/manage-load-error";
import { StaffSection } from "@/components/admin/manage/staff-section";
import { requireAdminArea } from "@/lib/admin/auth";
import { t } from "@/lib/messages";
import { loadManageStaff } from "@/lib/server/admin-manage";

export const metadata: Metadata = {
  title: t("admin.manage.staff.title"),
};

export const instant = false;

export default async function ManageStaffPage() {
  const actor = await requireAdminArea("manage");
  const view = await loadManageStaff(actor);

  if (view.status === "error") {
    return <ManageLoadError title={t("admin.manage.staff.title")} />;
  }

  return <StaffSection staff={view.data.staff} services={view.data.services} />;
}
