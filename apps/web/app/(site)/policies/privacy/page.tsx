import { Message } from "@/lib/messages/customer";
import type { Metadata } from "next";

import { PolicyList, PolicyPage, PolicySection } from "@/components/site/policy-page";
import { OwnerInput } from "@/components/site/owner-input";
import { t, type MessageKey } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: t("site.policies.privacy.meta.title"),
  description: t("site.policies.privacy.meta.description"),
  path: "/policies/privacy",
});

const collectedItems = [
  "site.policies.privacy.collect.name",
  "site.policies.privacy.collect.otp",
  "site.policies.privacy.collect.bookings",
  "site.policies.privacy.collect.messages",
] as const satisfies readonly MessageKey[];

const whyItems = [
  "site.policies.privacy.why.bookings",
  "site.policies.privacy.why.updates",
  "site.policies.privacy.why.records",
] as const satisfies readonly MessageKey[];

/**
 * Privacy policy draft. It describes what this app actually does with
 * personal data and still needs a DPDP review before launch
 * (docs/UX-JOURNEYS.md §3.5, docs/SPEC.md §2 rule 7).
 */
export default function PrivacyPolicyPage() {
  const nodeEnv = process.env.NODE_ENV;

  return (
    <PolicyPage
      titleKey="site.policies.privacy.title"
      introKey="site.policies.privacy.intro"
      currentHref="/policies/privacy"
    >
      <PolicySection headingKey="site.policies.privacy.who.heading">
        <p>{<Message id="site.policies.privacy.who.body" />}</p>
      </PolicySection>

      <PolicySection headingKey="site.policies.privacy.collect.heading">
        <PolicyList items={collectedItems} />
      </PolicySection>

      <PolicySection headingKey="site.policies.privacy.why.heading">
        <PolicyList items={whyItems} />
      </PolicySection>

      <PolicySection headingKey="site.policies.privacy.consent.heading">
        <p>{<Message id="site.policies.privacy.consent.body" />}</p>
      </PolicySection>

      <PolicySection headingKey="site.policies.privacy.payments.heading">
        <p>{<Message id="site.policies.privacy.payments.body" />}</p>
      </PolicySection>

      <PolicySection headingKey="site.policies.privacy.sharing.heading">
        <p>{<Message id="site.policies.privacy.sharing.body" />}</p>
      </PolicySection>

      <PolicySection headingKey="site.policies.privacy.retention.heading">
        <OwnerInput messageKey="site.policies.privacy.retention.body" nodeEnv={nodeEnv} />
      </PolicySection>

      <PolicySection headingKey="site.policies.privacy.rights.heading">
        <p>{<Message id="site.policies.privacy.rights.export" />}</p>
        <p>{<Message id="site.policies.privacy.rights.delete" />}</p>
        <p>{<Message id="site.policies.privacy.rights.how" />}</p>
      </PolicySection>

      <PolicySection headingKey="site.policies.privacy.cookies.heading">
        <OwnerInput messageKey="site.policies.privacy.cookies.body" nodeEnv={nodeEnv} />
      </PolicySection>

      <PolicySection headingKey="site.policies.privacy.legal.heading">
        <p>{<Message id="site.policies.privacy.legal.body" />}</p>
      </PolicySection>
    </PolicyPage>
  );
}
