import type { Metadata } from "next";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";
export const metadata: Metadata = pageMetadata({
  title: t("contact.meta.title"),
  description: t("contact.meta.description"),
  path: "/contact",
});
export { default } from "@/components/site/contact";
