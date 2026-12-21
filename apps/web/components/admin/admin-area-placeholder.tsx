import type { AdminArea } from "@/lib/admin/roles";
import { t } from "@/lib/messages";

import { AREA_LABEL_KEYS } from "./area-labels";

/**
 * Placeholder body for a guarded admin area. The real screens arrive in the
 * later Phase 6 tasks; for now each page proves the shell, the guard and the
 * role matrix with honest placeholder text (no fake statistics).
 */
export function AdminAreaPlaceholder({ area }: { area: AdminArea }) {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="font-heading text-h1 text-foreground sm:text-display">
        {t(AREA_LABEL_KEYS[area])}
      </h1>
      <div className="rounded-xl border border-dashed border-border bg-card p-6 text-card-foreground">
        <p className="text-body text-muted-foreground">{t("admin.area.placeholder")}</p>
      </div>
    </div>
  );
}
