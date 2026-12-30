import { AccountPage } from "@/components/account/account-page";
import { t } from "@/lib/messages";

export const metadata = { title: t("account.login"), robots: { index: false, follow: false } };

export default function LoginPage() {
  return <AccountPage mode="login" />;
}
