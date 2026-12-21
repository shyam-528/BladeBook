import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/messages";

/** Loading state for a guarded admin area (docs/UX-JOURNEYS.md §7.2). */
export default function AdminLoading() {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <p role="status" className="sr-only">
        {t("common.loading")}
      </p>
      <Skeleton className="h-9 w-56" />
      <Skeleton className="h-24 w-full rounded-xl" />
    </div>
  );
}
