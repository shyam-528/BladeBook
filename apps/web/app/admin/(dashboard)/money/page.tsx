import type { Metadata } from "next";

import { AdminAreaPlaceholder } from "@/components/admin/admin-area-placeholder";
import { requireAdminArea } from "@/lib/admin/auth";
import { t } from "@/lib/messages";

export const metadata: Metadata = {
  title: t("admin.nav.money"),
};

export const instant = false;

/** Payments, refunds, cash-up and commission (T6). Owner all, receptionist payments. */
export default async function AdminMoneyPage() {
  await requireAdminArea("money");

  return <AdminAreaPlaceholder area="money" />;
}
