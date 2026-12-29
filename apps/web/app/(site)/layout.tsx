import localFont from "next/font/local";
import "./storefront.css";
import { CustomerPage } from "@/components/site/customer-page";
import { MobileBottomBar } from "@/components/site/mobile-bottom-bar";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteHeader } from "@/components/site/site-header";

const display = localFont({
  src: "./fonts/Prata-latin.woff2",
  weight: "400",
  display: "swap",
  variable: "--font-prata",
});

/**
 * Public storefront shell: header, footer and the fixed mobile action bar.
 *
 * Pages under this group own their <main id="main-content"> landmark (as do
 * the root loading, error and not-found states), so the skip link in the public
 * layout always lands on page content. The bottom padding reserves the height
 * of the fixed bar, its top border and the iOS safe area, so it never covers the content.
 */
export default function SiteLayout({ children }: LayoutProps<"/">) {
  return (
    <CustomerPage>
      <div
        className={
          display.variable +
          " storefront flex flex-1 flex-col pb-[calc(var(--spacing-bottom-bar)+1px+env(safe-area-inset-bottom))] lg:pb-0"
        }
      >
        <SiteHeader />
        {children}
        <SiteFooter />
        <MobileBottomBar />
      </div>
    </CustomerPage>
  );
}
