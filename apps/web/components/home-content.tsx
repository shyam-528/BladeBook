import { Info } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { t } from "@/lib/messages";

export interface HomeContentProps {
  /**
   * NODE_ENV of the running process. Passed in so the placeholder gate is
   * deterministic and both branches can be unit-tested (SPEC §2 rule 3).
   */
  nodeEnv: string | undefined;
}

/**
 * Storefront content for the home page. Missing shop facts are shown as a
 * clearly marked placeholder outside production only; the page passes the
 * real NODE_ENV.
 */
export function HomeContent({ nodeEnv }: HomeContentProps) {
  const showDevPlaceholder = nodeEnv !== "production";

  return (
    <main
      id="main-content"
      className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-8 px-gutter py-12 sm:px-gutter-md sm:py-16"
    >
      <header className="flex flex-col items-start gap-3">
        <p className="text-caption font-medium tracking-[0.2em] text-muted-foreground uppercase">
          {t("home.eyebrow")}
        </p>
        <h1 className="font-heading text-h1 text-foreground sm:text-display">{t("home.title")}</h1>
        <p className="max-w-prose text-body text-muted-foreground">{t("home.intro")}</p>
      </header>

      {showDevPlaceholder ? (
        <Alert variant="notice" className="grid-cols-[auto_1fr] items-start">
          <Info aria-hidden="true" />
          <AlertDescription>{t("home.placeholder")}</AlertDescription>
        </Alert>
      ) : null}

      <section
        aria-labelledby="shop-contact-heading"
        className="flex flex-col gap-2 border-t border-border pt-6"
      >
        <h2 id="shop-contact-heading" className="font-sans text-label font-medium text-foreground">
          {t("home.contactLabel")}
        </h2>
        <address className="flex flex-col gap-1 text-small text-muted-foreground not-italic">
          <span>{t("home.address")}</span>
          <a
            href="tel:+919538329732"
            className="w-fit underline underline-offset-4 hover:decoration-2"
          >
            {t("home.phoneDisplay")}
          </a>
          <span>{t("home.hours")}</span>
        </address>
      </section>
    </main>
  );
}
