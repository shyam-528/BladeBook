import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { t } from "@/lib/messages";
import QueuePage, { metadata } from "./page";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Queue page", () => {
  it("renders one h1 and the join heading", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: { services: [], staff: [] } }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    render(<QueuePage />);

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent(t("queue.title"));
    expect(
      await screen.findByRole("heading", { level: 2, name: t("queue.form.heading") }),
    ).toBeInTheDocument();
  });

  it("has its own title and description for search results", () => {
    expect(metadata.title).toBe(t("queue.meta.title"));
    expect(metadata.description).toBe(t("queue.meta.description"));
    expect(metadata.alternates?.canonical).toBe("/queue");
  });
});
