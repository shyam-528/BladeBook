import type { Metadata } from "next";

import { ManageLoadError } from "@/components/admin/manage/manage-load-error";
import { ServicesSection } from "@/components/admin/manage/services-section";
import { requireAdminArea } from "@/lib/admin/auth";
import { t } from "@/lib/messages";
import { loadManageServices } from "@/lib/server/admin-manage";

export const metadata: Metadata = {
  title: t("admin.manage.services.title"),
};

export const instant = false;

export default async function ManageServicesPage() {
  const actor = await requireAdminArea("manage");
  const view = await loadManageServices(actor);

  if (view.status === "error") {
    return <ManageLoadError title={t("admin.manage.services.title")} />;
  }

  return (
    <ServicesSection
      services={view.data.services}
      bufferMinutes={view.data.bufferMinutes}
    />
  );
}
