import { EmptyState } from "@/components/ui/empty-state";
import { t } from "@/lib/messages";

/**
 * Gallery tab. The schema has no gallery table (Phase 1's data model does not
 * include one), so there is nothing honest to upload or list here yet. This is
 * an explicit "not available" state, not a fake empty gallery; adding the table
 * and a Storage bucket is a separate migration.
 */
export function GallerySection() {
  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("admin.manage.gallery.title")}
        </h1>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.manage.gallery.intro")}
        </p>
      </header>
      <EmptyState
        title={t("admin.manage.gallery.unavailableTitle")}
        description={t("admin.manage.gallery.unavailableDescription")}
      />
    </section>
  );
}
