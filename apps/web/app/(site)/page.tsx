import type { Metadata } from "next";

import { JsonLd } from "@/components/seo/json-ld";
import { HomeContent } from "@/components/home-content";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";
import { buildHairSalonJsonLd } from "@/lib/structured-data";

export const metadata: Metadata = pageMetadata({
  title: t("home.meta.title"),
  description: t("home.meta.description"),
  path: "/",
});

export default function Home() {
  return (
    <>
      <JsonLd data={buildHairSalonJsonLd()} />
      <HomeContent nodeEnv={process.env.NODE_ENV} />
    </>
  );
}
