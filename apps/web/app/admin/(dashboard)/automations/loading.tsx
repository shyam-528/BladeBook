import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/messages";

/** Automations loading state: rule cards and log skeletons, never fake data. */
export default function AutomationsLoading() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-busy="true">
      <span className="sr-only">{t("admin.automations.states.loading")}</span>
      <Skeleton className="h-9 w-56" />
      <Skeleton className="h-4 w-full max-w-md" />
      <div className="flex gap-2">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-touch w-20" />
        ))}
      </div>
      {Array.from({ length: 3 }, (_, index) => (
        <div
          key={index}
          className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
        >
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-4 w-full max-w-sm" />
          <Skeleton className="h-4 w-40" />
        </div>
      ))}
    </div>
  );
}
