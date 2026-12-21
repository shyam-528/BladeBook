import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/messages";

/** Loading state for every Manage tab: a heading and list skeleton, no fake rows. */
export default function ManageLoading() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-label={t("states.loading.title")}>
      <Skeleton className="h-10 w-48" />
      <Skeleton className="h-5 w-full max-w-prose" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}
