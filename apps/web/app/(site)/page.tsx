import type { Metadata } from "next";

import { HomeContent } from "@/components/home-content";
import { t } from "@/lib/messages";

export const metadata: Metadata = {
  title: t("home.meta.title"),
  description: t("home.meta.description"),
};

export default function Home() {
  return <HomeContent nodeEnv={process.env.NODE_ENV} />;
}
