import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SiteHeader } from "@/components/site/site-header";
import { PopularServicesView } from "@/components/home/popular-services";
import { CustomerLanguage, Message } from "./customer";
import { en } from "./en";
import { ta } from "./ta";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("customer language", () => {
  it("has a nonempty Tamil translation with the same placeholders for every public message", () => {
    function compare(source: unknown, target: unknown, path: string) {
      if (typeof source === "string") {
        expect(target, path).toBeTypeOf("string");
        expect(String(target).trim(), path).not.toBe("");
        const fields = (s: string) => s.match(/\{\w+\}/g)?.sort() ?? [];
        expect(fields(String(target)), path).toEqual(fields(source));
        return;
      }
      for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
        compare(value, (target as Record<string, unknown>)[key], path + "." + key);
      }
    }
    for (const [key, group] of Object.entries(en)) {
      if (key !== "admin" && key !== "dev") compare(group, ta[key as keyof typeof ta], key);
    }
  });

  it("switches empty and error states with the header and restores the choice", () => {
    const view = (error: boolean) => (
      <CustomerLanguage>
        <SiteHeader />
        <PopularServicesView result={error ? { status: "error" } : { status: "ok", data: [] }} />
        <Message id="states.error.reference" values={{ reference: "ABC" }} />
      </CustomerLanguage>
    );
    const { rerender, unmount } = render(view(false));
    expect(screen.getByText(en.home.services.emptyTitle)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "தமிழ்" }));
    expect(screen.getByText(ta.home.services.emptyTitle)).toBeVisible();
    expect(screen.getByText(/குறிப்பு எண்: ABC/)).toBeVisible();
    rerender(view(true));
    expect(screen.getByText(ta.home.services.errorTitle)).toBeVisible();
    expect(screen.getByRole("link", { name: ta.common.retry })).toBeVisible();
    unmount();
    render(view(false));
    expect(screen.getByText(ta.home.services.emptyTitle)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "English" }));
    expect(document.documentElement.lang).toBe("en");
  });

  it("ignores invalid stored values and works with storage blocked", () => {
    localStorage.setItem("honeyglow.language", "xx");
    render(
      <CustomerLanguage>
        <SiteHeader />
      </CustomerLanguage>,
    );
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    fireEvent.click(screen.getByRole("button", { name: "தமிழ்" }));
    expect(document.documentElement.lang).toBe("ta");
    vi.restoreAllMocks();
    fireEvent.click(screen.getByRole("button", { name: "English" }));
  });
});
