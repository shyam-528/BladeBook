import { Message } from "@/lib/messages/customer";
import type { Metadata } from "next";

import { PolicyPage, PolicySection } from "@/components/site/policy-page";
import { OwnerInput } from "@/components/site/owner-input";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: t("site.policies.terms.meta.title"),
  description: t("site.policies.terms.meta.description"),
  path: "/policies/terms",
});

/**
 * Terms of service draft: short, plain-language terms grounded in the
 * verified shop facts. Legal wording is marked for review, not invented.
 */
export default function TermsOfServicePage() {
  const nodeEnv = process.env.NODE_ENV;

  return (
    <PolicyPage
      titleKey="site.policies.terms.title"
      introKey="site.policies.terms.intro"
      currentHref="/policies/terms"
    >
      <PolicySection headingKey="site.policies.terms.shop.heading">
        <p>{<Message id="site.policies.terms.shop.body" />}</p>
      </PolicySection>

      <PolicySection headingKey="site.policies.terms.booking.heading">
        <p>{<Message id="site.policies.terms.booking.body" />}</p>
        <p>{<Message id="site.policies.terms.booking.contact" />}</p>
      </PolicySection>

      <PolicySection headingKey="site.policies.terms.prices.heading">
        <p>{<Message id="site.policies.terms.prices.body" />}</p>
        <p>{<Message id="site.policies.terms.prices.payment" />}</p>
      </PolicySection>

      <PolicySection headingKey="site.policies.terms.changes.heading">
        <p>{<Message id="site.policies.terms.changes.body" />}</p>
      </PolicySection>

      <PolicySection headingKey="site.policies.terms.messages.heading">
        <p>{<Message id="site.policies.terms.messages.body" />}</p>
      </PolicySection>

      <PolicySection headingKey="site.policies.terms.content.heading">
        <p>{<Message id="site.policies.terms.content.body" />}</p>
      </PolicySection>

      <PolicySection headingKey="site.policies.terms.liability.heading">
        <OwnerInput messageKey="site.policies.terms.liability.body" nodeEnv={nodeEnv} />
      </PolicySection>

      <PolicySection headingKey="site.policies.terms.law.heading">
        <OwnerInput messageKey="site.policies.terms.law.body" nodeEnv={nodeEnv} />
      </PolicySection>

      <PolicySection headingKey="site.policies.terms.updates.heading">
        <p>{<Message id="site.policies.terms.updates.body" />}</p>
      </PolicySection>
    </PolicyPage>
  );
}
