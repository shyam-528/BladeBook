"use client";

import { useRef, useState } from "react";
import { useCustomerAccount } from "@/components/account/customer-access";
import { Menu, UserRound, X } from "lucide-react";
import Link from "next/link";
import { ShopMark } from "@/components/site/shop-mark";
import { chooseLanguage, useLanguage, useT } from "@/lib/messages/customer";
import { siteNavLinks } from "@/lib/site-links";
import { cn } from "@/lib/utils";

export function SiteHeader() {
  const t = useT();
  const { account } = useCustomerAccount();
  const tamil = useLanguage() === "ta";
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <header
      id="page-top"
      className="shop-header surface-dark"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <div className="shop-wrap header-row">
        <Link href="/" onClick={() => setOpen(false)} className="shop-wordmark">
          <ShopMark />
        </Link>
        <div className="ml-auto flex items-center gap-1 lg:order-3 lg:ml-0 lg:gap-5">
          <button
            type="button"
            lang={tamil ? "en" : "ta"}
            onClick={() => chooseLanguage(tamil ? "en" : "ta")}
            className="language-toggle"
          >
            {tamil ? "English" : "தமிழ்"}
          </button>
          <Link
            href={account ? "/my-bookings" : "/login"}
            onClick={() => setOpen(false)}
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 text-sm font-semibold hover:text-[#dab898]"
            aria-label={account ? t("account.title") : t("account.login")}
          >
            <UserRound aria-hidden="true" size={19} />
            <span className="hidden max-w-24 truncate min-[1420px]:inline">
              {account?.username ?? t("account.login")}
            </span>
          </Link>
          <Link className="classic-action header-cta" href="/book">
            {t("site.actions.bookNow")}
          </Link>
          <button
            type="button"
            ref={trigger}
            aria-controls="storefront-links"
            aria-label={open ? t("common.close") : t("site.nav.mainLabel")}
            aria-expanded={open}
            className="grid size-touch place-items-center rounded-md lg:hidden"
            onClick={() => setOpen(!open)}
          >
            {open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
          </button>
        </div>
        <nav
          id="storefront-links"
          aria-label={t("site.nav.mainLabel")}
          className={cn("w-full pb-3 lg:order-2 lg:block lg:w-auto lg:pb-0", !open && "hidden")}
        >
          <ul className="main-links">
            {siteNavLinks.map((link) => (
              <li key={link.href}>
                <Link href={link.href} onClick={() => setOpen(false)} className="shop-link">
                  {t(link.labelKey)}
                </Link>
              </li>
            ))}
          </ul>
          <Link
            className="shop-link account-link"
            href="/my-bookings"
            onClick={() => setOpen(false)}
          >
            {t("myBookings.title")}
          </Link>
        </nav>
      </div>
    </header>
  );
}
