import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const feedbackService = vi.hoisted(() => ({ getFeedbackPage: vi.fn() }));

vi.mock("@/lib/server/feedback", () => feedbackService);

import { t } from "@/lib/messages";
import FeedbackPage, { metadata } from "./page";

const TOKEN = "abcdefghijklmnopqrstuvwxyz012345";
const GOOGLE = "https://g.page/r/example/review";

async function renderPage(token = TOKEN) {
  render(
    await FeedbackPage({ params: Promise.resolve({ token }), searchParams: Promise.resolve({}) }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  feedbackService.getFeedbackPage.mockResolvedValue({
    status: "ok",
    data: {
      appointmentId: "appointment-1",
      firstName: "Asha",
      visitDate: "Wednesday 16 December 2026",
      alreadySubmitted: false,
      googleReviewUrl: GOOGLE,
    },
  });
});

describe("Feedback page", () => {
  it("greets the customer and shows the rating form", async () => {
    await renderPage();

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(t("feedback.title"));
    expect(
      screen.getByText(t("feedback.intro", { name: "Asha", date: "Wednesday 16 December 2026" })),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(5);
    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
  });

  it("shows the thank-you state for a visit that already has feedback", async () => {
    feedbackService.getFeedbackPage.mockResolvedValue({
      status: "ok",
      data: {
        appointmentId: "appointment-1",
        firstName: "Asha",
        visitDate: "Wednesday 16 December 2026",
        alreadySubmitted: true,
        googleReviewUrl: GOOGLE,
      },
    });

    await renderPage();

    expect(screen.getByText(t("feedback.alreadySubmitted"))).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("feedback.googleReviewLink") })).toHaveAttribute(
      "href",
      GOOGLE,
    );
  });

  it("explains an invalid link with the shop phone", async () => {
    feedbackService.getFeedbackPage.mockResolvedValue({
      status: "error",
      error: {
        code: "FEEDBACK_LINK_INVALID",
        message: "This feedback link is invalid or has expired.",
        status: 404,
      },
    });

    await renderPage();

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      t("feedback.invalidTitle"),
    );
    expect(screen.getByText(t("feedback.invalidBody", { phone: "+91 95383 29732" }))).toBeInTheDocument();
  });

  it("shows a retry-style error when the page cannot be read", async () => {
    feedbackService.getFeedbackPage.mockResolvedValue({
      status: "error",
      error: { code: "INTERNAL_ERROR", message: "Something went wrong.", status: 500 },
    });

    await renderPage();

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(t("feedback.errorTitle"));
    expect(screen.getByText(t("feedback.errorBody"))).toBeInTheDocument();
  });

  it("is never indexed by search engines", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.title).toBe(t("feedback.meta.title"));
  });
});
