import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { t } from "@/lib/messages";

/** Shared error state for a Manage tab whose data could not be read. */
export function ManageLoadError({ title }: { title: string }) {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="font-heading text-h1 text-foreground sm:text-display">{title}</h1>
      <ErrorState
        title={t("admin.manage.common.loadErrorTitle")}
        description={t("admin.manage.common.loadErrorDescription")}
        action={
          <Button asChild variant="outline">
            <a href="/admin/manage">{t("admin.manage.common.retry")}</a>
          </Button>
        }
      />
    </div>
  );
}
