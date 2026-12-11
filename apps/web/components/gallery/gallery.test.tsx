import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { GalleryItem } from "@/lib/data/gallery";
import { t } from "@/lib/messages";
import { GalleryFilters, GallerySkeleton, GalleryView, tagAnchorId } from "./gallery";

/** Test-only fixtures; they are never rendered as shop content. */
const haircutPhoto: GalleryItem = {
  id: "photo-1",
  photoUrl: "https://example.test/haircut.jpg",
  alt: "A short haircut",
  tag: "Haircut",
};

const beardPhoto: GalleryItem = {
  id: "photo-2",
  photoUrl: "https://example.test/beard.jpg",
  alt: "A trimmed beard",
  tag: "Beard trim",
};

const untaggedPhoto: GalleryItem = {
  id: "photo-3",
  photoUrl: "https://example.test/shave.jpg",
  alt: "A close shave",
  tag: null,
};

const missingPhoto: GalleryItem = {
  id: "photo-4",
  photoUrl: null,
  alt: null,
  tag: null,
};

function galleryWith(items: GalleryItem[]) {
  return { status: "ok" as const, data: { items } };
}

describe("Gallery view", () => {
  it("shows the honest empty state in production without placeholder images", () => {
    render(<GalleryView result={galleryWith([])} nodeEnv="production" />);

    expect(screen.getByRole("heading", { name: t("gallery.emptyTitle") })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("gallery.emptyAction") })).toHaveAttribute(
      "href",
      "/services",
    );
    expect(screen.queryByText(t("gallery.devTile", { number: 1 }))).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("shows labelled development placeholders next to the empty state outside production", () => {
    render(<GalleryView result={galleryWith([])} nodeEnv="development" />);

    expect(screen.getByRole("heading", { name: t("gallery.emptyTitle") })).toBeInTheDocument();
    expect(screen.getByText(t("gallery.devTile", { number: 1 }))).toBeInTheDocument();
    expect(screen.getByText(t("gallery.devTile", { number: 4 }))).toBeInTheDocument();
    expect(screen.getByText(t("gallery.devNote"))).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("hides the filter chips while there is no data", () => {
    render(<GalleryView result={galleryWith([])} nodeEnv="development" />);

    expect(
      screen.queryByRole("navigation", { name: t("gallery.filters.label") }),
    ).not.toBeInTheDocument();
  });

  it("renders filter chips and group headings from the tags that exist", () => {
    render(
      <GalleryView
        result={galleryWith([haircutPhoto, beardPhoto, untaggedPhoto])}
        nodeEnv="development"
      />,
    );

    const filters = screen.getByRole("navigation", { name: t("gallery.filters.label") });

    expect(filters).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("gallery.filters.all") })).toHaveAttribute(
      "href",
      "#gallery-list",
    );
    expect(screen.getByRole("link", { name: "Haircut" })).toHaveAttribute(
      "href",
      `#${tagAnchorId("Haircut", 0)}`,
    );
    expect(screen.getByRole("link", { name: "Beard trim" })).toHaveAttribute(
      "href",
      `#${tagAnchorId("Beard trim", 1)}`,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Haircut" })).toHaveAttribute(
      "id",
      tagAnchorId("Haircut", 0),
    );
    expect(
      screen.getByRole("heading", { level: 2, name: t("gallery.groups.untagged") }),
    ).toBeInTheDocument();
  });

  it("renders next/image with the alt text stored for each photo", () => {
    render(<GalleryView result={galleryWith([haircutPhoto])} nodeEnv="production" />);

    expect(screen.getByAltText("A short haircut")).toBeInTheDocument();
  });

  it("never renders a photo item without a photo in production", () => {
    render(<GalleryView result={galleryWith([missingPhoto])} nodeEnv="production" />);

    expect(screen.queryByText(t("gallery.devMissingPhoto"))).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: t("gallery.emptyTitle") })).toBeInTheDocument();
  });

  it("labels a photo item without a photo in development", () => {
    render(<GalleryView result={galleryWith([missingPhoto])} nodeEnv="development" />);

    expect(screen.getByText(t("gallery.devMissingPhoto"))).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("shows a plain-language error state with a retry action", () => {
    render(<GalleryView result={{ status: "error" }} nodeEnv="development" />);

    expect(screen.getByRole("heading", { name: t("gallery.errorTitle") })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("common.retry") })).toHaveAttribute(
      "href",
      "/gallery",
    );
  });
});

describe("Gallery filters", () => {
  it("renders one 44 px chip per tag plus All", () => {
    render(<GalleryFilters tags={["Haircut", "Beard trim"]} />);

    const links = screen.getAllByRole("link");

    expect(links).toHaveLength(3);
    expect(links[0]).toHaveClass("min-h-touch");
  });
});

describe("Gallery skeleton", () => {
  it("is busy and announces the loading status in text", () => {
    render(<GallerySkeleton />);

    expect(screen.getByRole("status")).toHaveTextContent(t("gallery.loading"));
    expect(screen.getByLabelText(t("gallery.list.heading"))).toHaveAttribute("aria-busy", "true");
  });
});

describe("tagAnchorId", () => {
  it("slugs tag names and keeps ids unique with the index", () => {
    expect(tagAnchorId("Haircut", 0)).toBe("gallery-tag-0-haircut");
    expect(tagAnchorId("Beard trim", 1)).toBe("gallery-tag-1-beard-trim");
    expect(tagAnchorId("கட்டிங்", 2)).toBe("gallery-tag-2");
  });
});
