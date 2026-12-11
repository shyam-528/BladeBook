import { Phone } from "lucide-react";
import type { Metadata } from "next";

import { DevPlaceholder } from "@/components/dev-placeholder";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";
import { shop } from "@/lib/shop";

export const metadata: Metadata = pageMetadata({
  title: t("site.book.meta.title"),
  description: t("site.book.meta.description"),
  path: "/book",
});

/**
 * Placeholder for the booking entry point until the booking engine lands in
 * Phase 3. It offers the real phone number instead of a fake booking form.
 */
export default function BookPage() {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-gutter py-12 sm:px-gutter-md sm:py-16"
    >
      <header className="flex flex-col gap-3">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("site.book.title")}
        </h1>
        <p className="max-w-prose text-body text-muted-foreground">{t("site.book.description")}</p>
      </header>
      <div>
        <Button asChild>
          <a href={shop.phoneHref}>
            <Phone aria-hidden="true" />
            {t("site.actions.callShop")}
          </a>
        </Button>
      </div>
      <DevPlaceholder label={t("site.book.devPlaceholder")} nodeEnv={process.env.NODE_ENV} />
    </main>
  );
}
