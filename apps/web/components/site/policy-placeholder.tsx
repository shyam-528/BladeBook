import { Phone } from "lucide-react";

import { DevPlaceholder } from "@/components/dev-placeholder";
import { Button } from "@/components/ui/button";
import { t, type MessageKey } from "@/lib/messages";
import { shop } from "@/lib/shop";

export interface PolicyPlaceholderProps {
  /** Catalogue key of the policy title, e.g. "site.policies.privacy". */
  titleKey: MessageKey;
  /** NODE_ENV of the running process, for the development-only placeholder. */
  nodeEnv: string | undefined;
}

/**
 * Honest stand-in for a policy whose approved text is still missing
 * (docs/UX-JOURNEYS.md §3.5): it never invents legal copy.
 */
export function PolicyPlaceholder({ titleKey, nodeEnv }: PolicyPlaceholderProps) {
  return (
    <main
      id="main-content"
      className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-gutter py-12 sm:px-gutter-md sm:py-16"
    >
      <header className="flex flex-col gap-3">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">{t(titleKey)}</h1>
        <p className="max-w-prose text-body text-muted-foreground">{t("site.policies.pending")}</p>
      </header>
      <DevPlaceholder label={t("site.policies.devPlaceholder")} nodeEnv={nodeEnv} />
      <div>
        <Button asChild>
          <a href={shop.phoneHref}>
            <Phone aria-hidden="true" />
            {t("site.actions.callShop")}
          </a>
        </Button>
      </div>
    </main>
  );
}
