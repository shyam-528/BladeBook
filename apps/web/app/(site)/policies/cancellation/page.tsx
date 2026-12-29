import { Message } from "@/lib/messages/customer";
import type { Metadata } from "next";

import { PolicyPage, PolicySection } from "@/components/site/policy-page";
import { OwnerInput } from "@/components/site/owner-input";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: t("site.policies.cancellation.meta.title"),
  description: t("site.policies.cancellation.meta.description"),
  path: "/policies/cancellation",
});

/**
 * Cancellation policy draft. The 2-hour rule is the only approved rule
 * (docs/SHOP.md); everything else is marked for owner input instead of
 * inventing a late-cancellation or no-show rule.
 */
export default function CancellationPolicyPage() {
  const nodeEnv = process.env.NODE_ENV;

  return (
    <PolicyPage
      titleKey="site.policies.cancellation.title"
      introKey="site.policies.cancellation.intro"
      currentHref="/policies/cancellation"
    >
      <PolicySection headingKey="site.policies.cancellation.free.heading">
        <p>{<Message id="site.policies.cancellation.free.body" />}</p>
      </PolicySection>

      <PolicySection headingKey="site.policies.cancellation.how.heading">
        <p>{<Message id="site.policies.cancellation.how.link" />}</p>
        <p>{<Message id="site.policies.cancellation.how.phone" />}</p>
      </PolicySection>

      <PolicySection headingKey="site.policies.cancellation.late.heading">
        <OwnerInput messageKey="site.policies.cancellation.late.body" nodeEnv={nodeEnv} />
      </PolicySection>

      <PolicySection headingKey="site.policies.cancellation.noShow.heading">
        <OwnerInput messageKey="site.policies.cancellation.noShow.body" nodeEnv={nodeEnv} />
      </PolicySection>

      <PolicySection headingKey="site.policies.cancellation.shopCancels.heading">
        <OwnerInput messageKey="site.policies.cancellation.shopCancels.body" nodeEnv={nodeEnv} />
      </PolicySection>

      <PolicySection headingKey="site.policies.cancellation.payment.heading">
        <p>{<Message id="site.policies.cancellation.payment.body" />}</p>
      </PolicySection>
    </PolicyPage>
  );
}
