import type { Metadata } from "next";
import { DM_Sans, DM_Serif_Display, Noto_Sans_Tamil } from "next/font/google";

import { SkipLink } from "@/components/skip-link";
import { t } from "@/lib/messages";
import "./globals.css";

const dmSans = DM_Sans({
  subsets: ["latin"],
  variable: "--font-dm-sans",
  display: "swap",
});

const dmSerifDisplay = DM_Serif_Display({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-dm-serif",
  display: "swap",
});

// Tamil fallback for the shop's two languages. Not preloaded until Tamil
// copy exists; the browser fetches it only when a Tamil glyph is rendered.
const notoSansTamil = Noto_Sans_Tamil({
  subsets: ["tamil"],
  variable: "--font-noto-tamil",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: t("meta.title"),
  description: t("meta.description"),
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${dmSans.variable} ${dmSerifDisplay.variable} ${notoSansTamil.variable} h-full`}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground antialiased">
        <SkipLink />
        {children}
      </body>
    </html>
  );
}
