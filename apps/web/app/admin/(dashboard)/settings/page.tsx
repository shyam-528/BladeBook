import type { Metadata } from "next";

import { AdminAreaPlaceholder } from "@/components/admin/admin-area-placeholder";
import { requireAdminArea } from "@/lib/admin/auth";
import { t } from "@/lib/messages";

export const metadata: Metadata = {
  title: t("admin.nav.settings"),
};

export const instant = false;

/** Settings, roles and staff accounts (T8). Owner only. */
export default async function AdminSettingsPage() {
  await requireAdminArea("settings");

  return <AdminAreaPlaceholder area="settings" />;
}
