import type { Metadata } from "next";

import { AdminAreaPlaceholder } from "@/components/admin/admin-area-placeholder";
import { requireAdminArea } from "@/lib/admin/auth";
import { t } from "@/lib/messages";

export const metadata: Metadata = {
  title: t("admin.nav.audit"),
};

export const instant = false;

/** Audit log read view (T8). Owner only. */
export default async function AdminAuditPage() {
  await requireAdminArea("audit");

  return <AdminAreaPlaceholder area="audit" />;
}
