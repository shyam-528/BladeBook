"use client";
import type { ReactNode } from "react";
import Link from "next/link";
import { Ornament } from "@/components/site/shop-mark";
import { useT } from "@/lib/messages/customer";

export function SectionHeading({
  id,
  title,
  action,
}: {
  id: string;
  title: string;
  action?: ReactNode;
}) {
  const t = useT();
  const kicker = id.startsWith("popular-")
    ? "display.menu"
    : id.startsWith("barbers-")
      ? "display.team"
      : id === "find-us-heading"
        ? "display.find"
        : null;
  return (
    <div className="classic-heading">
      {kicker && <p className="shop-kicker">{t(kicker)}</p>}
      <h2 id={id}>{title}</h2>
      <Ornament />
      {action}
    </div>
  );
}
export function SectionActionLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="section-link">
      {children}
    </Link>
  );
}
