import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/messages";

/** Loading skeleton for the Insights cards (aria-busy plus a text status). */
export default function InsightsLoading() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-busy="true">
      <span className="sr-only">{t("admin.insights.states.loading")}</span>
      <Skeleton className="h-10 w-40" />
      <Skeleton className="h-5 w-full max-w-prose" />
      <Skeleton className="h-40 w-full rounded-xl" />
      <div className="grid gap-4 xl:grid-cols-2">
        <Skeleton className="h-64 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
        <Skeleton className="h-40 w-full rounded-xl" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    </div>
  );
}
