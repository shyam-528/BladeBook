import { Message } from "@/lib/messages/customer";
import type { Metadata } from "next";

import { PolicyPage, PolicySection } from "@/components/site/policy-page";
import { OwnerInput } from "@/components/site/owner-input";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: t("site.policies.refund.meta.title"),
  description: t("site.policies.refund.meta.description"),
  path: "/policies/refund",
});

/**
 * Refund policy draft, grounded in the one approved rule from docs/SHOP.md:
 * a full refund when the appointment is cancelled 2 hours before.
 */
export default function RefundPolicyPage() {
  const nodeEnv = process.env.NODE_ENV;

  return (
    <PolicyPage
      titleKey="site.policies.refund.title"
      introKey="site.policies.refund.intro"
      currentHref="/policies/refund"
    >
      <PolicySection headingKey="site.policies.refund.rule.heading">
        <p>{<Message id="site.policies.refund.rule.body" />}</p>
      </PolicySection>

      <PolicySection headingKey="site.policies.refund.how.heading">
        <p>{<Message id="site.policies.refund.how.body" />}</p>
        <OwnerInput messageKey="site.policies.refund.how.timing" nodeEnv={nodeEnv} />
      </PolicySection>

      <PolicySection headingKey="site.policies.refund.late.heading">
        <OwnerInput messageKey="site.policies.refund.late.body" nodeEnv={nodeEnv} />
      </PolicySection>

      <PolicySection headingKey="site.policies.refund.payment.heading">
        <p>{<Message id="site.policies.refund.payment.body" />}</p>
      </PolicySection>
    </PolicyPage>
  );
}
