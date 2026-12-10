import { PolicyPlaceholder } from "@/components/site/policy-placeholder";

export default function PrivacyPolicyPage() {
  return <PolicyPlaceholder titleKey="site.policies.privacy" nodeEnv={process.env.NODE_ENV} />;
}
