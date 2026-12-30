"use client";

import Image from "next/image";
import Link from "next/link";
import { Scissors } from "lucide-react";
import { CustomerAccess } from "./customer-access";
import { useT } from "@/lib/messages/customer";
import { shop } from "@/lib/shop";

export function AccountPage({ mode }: { mode: "login" | "register" }) {
  const t = useT();
  const register = mode === "register";
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="grid flex-1 place-items-center bg-[var(--paper)] px-4 py-6 sm:px-8 sm:py-12"
    >
      <div className="grid w-full max-w-[950px] overflow-hidden border border-border bg-white shadow-[0_16px_48px_#3824170d] md:grid-cols-[0.9fr_1.1fr]">
        <div
          className="relative hidden min-h-[520px] bg-[var(--charcoal)] md:block"
          aria-hidden="true"
        >
          <Image src="/barber/chair.jpg" fill sizes="440px" className="object-cover" alt="" />
          <div className="absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-black/80 via-black/10 to-transparent p-10 text-white">
            <div className="mb-4 flex items-center gap-3 text-[#e3c2a2]">
              <Scissors size={25} />
              <span className="h-px w-12 bg-current" />
            </div>
            <p className="font-heading text-4xl">{shop.name}</p>
            <p className="mt-2 text-xs font-semibold tracking-[.19em] uppercase">
              {shop.addressParts.locality}
            </p>
          </div>
        </div>
        <div className="flex min-w-0 flex-col justify-center px-5 py-7 sm:p-10 lg:px-14">
          <nav
            aria-label={t("account.title")}
            className="mb-7 flex border-b border-border text-sm font-semibold"
          >
            {(["login", "register"] as const).map((item) => (
              <Link
                key={item}
                href={item === "login" ? "/login" : "/signup"}
                aria-current={item === mode ? "page" : undefined}
                className="-mb-px flex min-h-11 flex-1 items-center justify-center border-b-2 border-transparent px-1 text-center text-muted-foreground aria-[current=page]:border-[var(--latte)] aria-[current=page]:text-[var(--latte)]"
              >
                {t(item === "login" ? "account.login" : "account.register")}
              </Link>
            ))}
          </nav>
          <h1 className="font-heading text-[1.75rem] leading-snug sm:text-[2rem]">
            {t(register ? "account.registerHeading" : "account.welcome")}
          </h1>
          <p className="mt-2 mb-6 text-sm leading-relaxed text-muted-foreground">
            {t(register ? "account.registerHelp" : "account.loginHelp")}
          </p>
          <CustomerAccess
            key={mode}
            pageMode={mode}
            account={null}
            failed={false}
            onChange={() => {}}
          />
          <Link
            href="/book"
            className="mt-4 inline-flex min-h-11 items-center justify-center text-sm font-medium text-[var(--latte)] underline underline-offset-4"
          >
            {t("account.guestLink")}
          </Link>
        </div>
      </div>
    </main>
  );
}
