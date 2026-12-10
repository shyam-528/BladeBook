import { PolicyPlaceholder } from "@/components/site/policy-placeholder";

export default function TermsPolicyPage() {
  return <PolicyPlaceholder titleKey="site.policies.terms" nodeEnv={process.env.NODE_ENV} />;
}
