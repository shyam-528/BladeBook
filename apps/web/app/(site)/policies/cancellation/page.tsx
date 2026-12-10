import { PolicyPlaceholder } from "@/components/site/policy-placeholder";

export default function CancellationPolicyPage() {
  return <PolicyPlaceholder titleKey="site.policies.cancellation" nodeEnv={process.env.NODE_ENV} />;
}
