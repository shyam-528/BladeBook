import type { Metadata } from "next";

import { AdminAreaPlaceholder } from "@/components/admin/admin-area-placeholder";
import { requireAdminArea } from "@/lib/admin/auth";
import { t } from "@/lib/messages";

export const metadata: Metadata = {
  title: t("admin.nav.automations"),
};

export const instant = false;

/** Automation toggles, templates and delivery log (T5). Owner only. */
export default async function AdminAutomationsPage() {
  await requireAdminArea("automations");

  return <AdminAreaPlaceholder area="automations" />;
}
