import type { Metadata } from "next";
import Link from "next/link";

import { AutomationsBoard } from "@/components/admin/automations/automations-board";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { requireAdminArea } from "@/lib/admin/auth";
import { parseAutomationGroup, parseLogFilters } from "@/lib/admin/automations";
import { t } from "@/lib/messages";
import { loadAutomations } from "@/lib/server/admin-automations";

export const metadata: Metadata = {
  title: t("admin.automations.title"),
};

export const instant = false;

/**
 * Automations (docs/UX-JOURNEYS.md ??6.4): every rule with its switch, timing,
 * template preview, test send and last activity, plus the delivery and failure
 * log. Owner only: the guard resolves the role from the database and the
 * service re-checks it before reading anything.
 */
export default async function AdminAutomationsPage({
  searchParams,
}: PageProps<"/admin/automations">) {
  const actor = await requireAdminArea("automations");
  const params = await searchParams;
  const group = parseAutomationGroup(params.group);
  const filters = parseLogFilters({
    rule: params.logRule,
    status: params.logStatus,
    from: params.logFrom,
    to: params.logTo,
  });
  const result = await loadAutomations(actor, { group, logFilters: filters });

  if (result.status === "error") {
    const forbidden = result.error.code === "FORBIDDEN";

    return (
      <div className="flex flex-col gap-6">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("admin.automations.title")}
        </h1>
        <ErrorState
          title={
            forbidden
              ? t("admin.automations.states.forbiddenTitle")
              : t("admin.automations.states.loadErrorTitle")
          }
          description={
            forbidden
              ? t("admin.automations.states.forbiddenDescription")
              : t("admin.automations.states.loadErrorDescription")
          }
          action={
            forbidden ? undefined : (
              <Button asChild variant="outline">
                <Link href="/admin/automations">{t("admin.automations.states.retry")}</Link>
              </Button>
            )
          }
        />
      </div>
    );
  }

  return <AutomationsBoard view={result.data} />;
}
