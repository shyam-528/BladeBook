import { MobileBottomBar } from "@/components/site/mobile-bottom-bar";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteHeader } from "@/components/site/site-header";

/**
 * Public storefront shell: header, footer and the fixed mobile action bar.
 *
 * Pages under this group own their <main id="main-content"> landmark (as do
 * the root loading, error and not-found states), so the skip link in the root
 * layout always lands on page content. The bottom padding reserves the height
 * of the fixed bar plus the iOS safe area, so it never covers the content.
 */
export default function SiteLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex flex-1 flex-col pb-[calc(var(--spacing-bottom-bar)+env(safe-area-inset-bottom))] lg:pb-0">
      <SiteHeader nodeEnv={process.env.NODE_ENV} />
      {children}
      <SiteFooter />
      <MobileBottomBar />
    </div>
  );
}
