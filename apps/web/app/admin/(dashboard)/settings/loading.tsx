import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/messages";

/** Loading skeleton for the settings sections (aria-busy + text status). */
export default function SettingsLoading() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-busy="true">
      <span className="sr-only">{t("admin.settings.states.loading")}</span>
      <Skeleton className="h-10 w-40" />
      <Skeleton className="h-5 w-full max-w-prose" />
      <Skeleton className="h-44 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
