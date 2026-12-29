import type { ReactNode } from "react";
import { SkipLink } from "@/components/skip-link";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <>
      <SkipLink />
      {children}
    </>
  );
}
