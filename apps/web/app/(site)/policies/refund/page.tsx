import { PolicyPlaceholder } from "@/components/site/policy-placeholder";

export default function RefundPolicyPage() {
  return <PolicyPlaceholder titleKey="site.policies.refund" nodeEnv={process.env.NODE_ENV} />;
}
