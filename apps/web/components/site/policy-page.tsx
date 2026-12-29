"use client";

import { MessageCircle, Phone } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/lib/messages/customer";
import { type MessageKey } from "@/lib/messages";
import { shop } from "@/lib/shop";
import { policyLinks } from "@/lib/site-links";

/**
 * Date shown on every policy page. Bump it whenever the draft text changes.
 * The policies stay drafts until the owner and legal review approve them.
 */
export const POLICY_LAST_UPDATED = "11 December 2026";

export interface PolicyPageProps {
  /** Catalogue key of the policy title, e.g. "site.policies.privacy.title". */
  titleKey: MessageKey;
  /** Catalogue key of the one-line summary under the title. */
  introKey: MessageKey;
  /** Route of this policy, so the related-policy list can skip it. */
  currentHref: string;
  children: ReactNode;
}

/**
 * Shared layout for the policy drafts (docs/UX-JOURNEYS.md §3.5): title,
 * a draft note visible in every environment, the last-updated date, the policy
 * body, a contact prompt and links to the other policies.
 */
export function PolicyPage({ titleKey, introKey, currentHref, children }: PolicyPageProps) {
  const t = useT();
  const relatedLinks = policyLinks.filter((link) => link.href !== currentHref);

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-gutter py-12 sm:px-gutter-md sm:py-16"
    >
      <header className="flex flex-col gap-4">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">{t(titleKey)}</h1>
        <p className="max-w-prose text-body text-muted-foreground">{t(introKey)}</p>
        <div className="flex flex-col gap-1 rounded-lg border border-brass bg-accent px-4 py-3">
          <p className="text-label font-medium text-foreground">
            {t("site.policies.common.draftTitle")}
          </p>
          <p className="text-small text-foreground/80">{t("site.policies.common.draftBody")}</p>
        </div>
        <p className="text-small text-muted-foreground">
          {t("site.policies.common.lastUpdated", { date: POLICY_LAST_UPDATED })}
        </p>
      </header>

      <div className="flex flex-col gap-8">{children}</div>

      <aside
        aria-labelledby="policy-contact-heading"
        className="flex flex-col gap-3 rounded-lg border border-border bg-muted px-4 py-5"
      >
        <h2 id="policy-contact-heading" className="font-heading text-h3 text-foreground">
          {t("site.policies.common.contactHeading")}
        </h2>
        <p className="text-small text-muted-foreground">{t("site.policies.common.contactBody")}</p>
        <div className="flex flex-wrap gap-3">
          <Button asChild size="sm">
            <a href={shop.phoneHref}>
              <Phone aria-hidden="true" />
              {t("site.policies.common.call")}
            </a>
          </Button>
          <Button asChild size="sm" variant="outline">
            <a href={shop.whatsappHref}>
              <MessageCircle aria-hidden="true" />
              {t("site.policies.common.whatsapp")}
            </a>
          </Button>
        </div>
      </aside>

      <nav
        aria-label={t("site.policies.common.relatedHeading")}
        className="border-t border-border pt-6"
      >
        <h2 className="font-sans text-label font-medium text-foreground">
          {t("site.policies.common.relatedHeading")}
        </h2>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
          {relatedLinks.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                className="inline-flex min-h-touch min-w-touch items-center text-small text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                {t(link.labelKey)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </main>
  );
}

export interface PolicySectionProps {
  headingKey: MessageKey;
  children: ReactNode;
}

/** One section of a policy: a heading and its prose body. */
export function PolicySection({ headingKey, children }: PolicySectionProps) {
  const t = useT();
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-heading text-h2 text-foreground">{t(headingKey)}</h2>
      <div className="flex flex-col gap-3 text-body text-muted-foreground">{children}</div>
    </section>
  );
}

export interface PolicyListProps {
  /** Catalogue keys of the bullet points, in display order. */
  items: readonly MessageKey[];
}

/** Bulleted list of policy points, styled to match the prose. */
export function PolicyList({ items }: PolicyListProps) {
  const t = useT();
  return (
    <ul className="flex list-disc flex-col gap-2 pl-5 marker:text-muted-foreground">
      {items.map((item) => (
        <li key={item}>{t(item)}</li>
      ))}
    </ul>
  );
}
