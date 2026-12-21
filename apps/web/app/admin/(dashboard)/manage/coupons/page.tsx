import type { Metadata } from "next";

import { CouponsSection } from "@/components/admin/manage/coupons-section";
import { ManageLoadError } from "@/components/admin/manage/manage-load-error";
import { requireAdminArea } from "@/lib/admin/auth";
import { t } from "@/lib/messages";
import { loadManageCoupons } from "@/lib/server/admin-manage";

export const metadata: Metadata = {
  title: t("admin.manage.coupons.title"),
};

export const instant = false;

export default async function ManageCouponsPage() {
  const actor = await requireAdminArea("manage");
  const view = await loadManageCoupons(actor);

  if (view.status === "error") {
    return <ManageLoadError title={t("admin.manage.coupons.title")} />;
  }

  return <CouponsSection rows={view.data.rows} />;
}
