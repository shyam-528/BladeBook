import { AccountPage } from "@/components/account/account-page";
import { t } from "@/lib/messages";

export const metadata = { title: t("account.register"), robots: { index: false, follow: false } };

export default function SignupPage() {
  return <AccountPage mode="register" />;
}
