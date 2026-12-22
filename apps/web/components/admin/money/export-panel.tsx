import { Button } from "@/components/ui/button";
import type { MoneyRange } from "@/lib/admin/money";
import { t } from "@/lib/messages";

import { MoneyRangeForm } from "./money-range-form";

/**
 * Export tab (docs/UX-JOURNEYS.md §6.5): pick a range, then download the
 * server-generated CSV through the GET route /admin/money/export.
 *
 * The link is a plain anchor: route handlers do not take part in client-side
 * navigation (Next.js route-handler docs). The route re-checks the role, builds
 * and escapes the file and writes the audit row.
 */
export function ExportPanel({
  range,
  canExportExpenses,
}: {
  range: MoneyRange;
  canExportExpenses: boolean;
}) {
  return (
    <section aria-labelledby="money-export-title" className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h2 id="money-export-title" className="font-heading text-h2 text-foreground">
          {t("admin.money.export.title")}
        </h2>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.money.export.intro")}
        </p>
      </header>

      <MoneyRangeForm tab="export" range={range} />

      <div className="flex flex-col gap-2">
        <Button asChild variant="secondary" className="w-fit">
          <a href={`/admin/money/export?from=${range.from}&to=${range.to}`}>
            {t("admin.money.export.download")}
          </a>
        </Button>
        <p className="text-caption text-muted-foreground">{t("admin.money.export.downloadHint")}</p>
        {canExportExpenses ? null : (
          <p className="text-caption text-muted-foreground">
            {t("admin.money.export.expenseNote")}
          </p>
        )}
        <p className="text-caption text-muted-foreground">
          {t("admin.money.export.emptyRangeNote")}
        </p>
      </div>
    </section>
  );
}
