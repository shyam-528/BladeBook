import type { Metadata } from "next";

import { AdminAreaPlaceholder } from "@/components/admin/admin-area-placeholder";
import { requireAdminArea } from "@/lib/admin/auth";
import { t } from "@/lib/messages";

export const metadata: Metadata = {
  title: t("admin.nav.insights"),
};

export const instant = false;

/** Revenue, utilisation, repeat and no-show rates (T7). Owner only. */
export default async function AdminInsightsPage() {
  await requireAdminArea("insights");

  return <AdminAreaPlaceholder area="insights" />;
}
