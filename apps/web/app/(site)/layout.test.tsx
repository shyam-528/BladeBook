import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import SiteLayout from "./layout";
import Home from "./page";

function renderLayout() {
  return render(
    <SiteLayout params={Promise.resolve({})}>
      <Home />
    </SiteLayout>,
  );
}

describe("Site layout", () => {
  it("provides the storefront landmarks around the page", () => {
    renderLayout();

    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Quick actions" })).toBeInTheDocument();
  });

  it("keeps the skip-link target on the page content", () => {
    renderLayout();

    const main = document.querySelector("#main-content");

    expect(main).not.toBeNull();
    expect(main?.tagName).toBe("MAIN");
  });
});
