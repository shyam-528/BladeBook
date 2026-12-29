"use client";

import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { t as english, translate, type MessageKey, type MessageValues } from "./index";
import { ta, tamilShop } from "./ta";
import { en } from "./en";
import { shop } from "@/lib/shop";

const storageKey = "honeyglow.language";
type Language = "en" | "ta";
const LanguageContext = createContext<Language>("en");
const listeners = new Set<() => void>();
let memory: Language | undefined;

function savedLanguage(): Language {
  if (memory) return memory;
  try {
    return window.localStorage.getItem(storageKey) === "ta" ? "ta" : "en";
  } catch {
    return "en";
  }
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  window.addEventListener("storage", notify);
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", notify);
  };
}

export function chooseLanguage(language: Language) {
  try {
    window.localStorage.setItem(storageKey, language);
    memory = undefined;
  } catch {
    // In private browsing, still allow switching for the current visit.
    memory = language;
  }
  for (const notify of listeners) notify();
}

export function CustomerLanguage({ children }: { children: ReactNode }) {
  const language = useSyncExternalStore(subscribe, savedLanguage, () => "en" as const);
  useEffect(() => {
    document.documentElement.lang = language;
    return () => {
      document.documentElement.lang = "en";
    };
  }, [language]);
  return <LanguageContext.Provider value={language}>{children}</LanguageContext.Provider>;
}

// A streamed Suspense boundary may hydrate after the header has already
// restored Tamil. Hydrate each reader with its own server snapshot first.
const noSubscription = () => () => {};
export function useLanguage() {
  const language = useContext(LanguageContext);
  return useSyncExternalStore(
    noSubscription,
    () => language,
    () => "en" as const,
  );
}

const tamil: typeof english = (key, values) =>
  key.startsWith("admin.") || key.startsWith("dev.")
    ? english(key, values)
    : translate(ta, key, values);

export function useT() {
  return useLanguage() === "ta" ? tamil : english;
}

export function useShopText() {
  return useLanguage() === "ta" ? tamilShop : shop;
}

export function Message({ id, values }: { id: MessageKey; values?: MessageValues }) {
  const t = useT();
  return <>{t(id, values)}</>;
}

const menuKeys = new Map<string, MessageKey>(
  (Object.keys(en.services.menuNames) as Array<keyof typeof en.services.menuNames>).map((key) => [
    en.services.menuNames[key],
    `services.menuNames.${key}` as const,
  ]),
);

// Keep arbitrary owner-supplied text intact, including service snapshots.
// Only known menu labels have translations. IDs, slugs and prices stay unchanged.
export function useCatalogueLabel() {
  const t = useT();
  return (label: string) => {
    const key = menuKeys.get(label);
    if (key) return t(key);
    switch (label) {
      case "Haircut":
        return t("services.names.haircut");
      case "Beard trim":
        return t("services.names.beard");
      case "Barber":
        return t("services.names.barber");
      default:
        return label;
    }
  };
}
