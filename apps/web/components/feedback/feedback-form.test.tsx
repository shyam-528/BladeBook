import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ apiPost: vi.fn() }));

vi.mock("@/lib/api-client", () => api);

import { FeedbackForm } from "./feedback-form";
import { t } from "@/lib/messages";

const TOKEN = "abcdefghijklmnopqrstuvwxyz012345";
const GOOGLE = "https://g.page/r/example/review";

beforeEach(() => {
  vi.clearAllMocks();
  api.apiPost.mockResolvedValue({
    ok: true,
    data: { thankYou: true, alreadySubmitted: false, googleReviewUrl: GOOGLE },
  });
});

describe("FeedbackForm", () => {
  it("offers five labelled rating choices and an optional comment", () => {
    render(<FeedbackForm token={TOKEN} googleReviewUrl={GOOGLE} />);

    expect(screen.getByRole("group", { name: t("feedback.ratingLegend") })).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(5);
    expect(
      screen.getByRole("radio", { name: t("feedback.ratingLabel", { value: 1, label: t("feedback.ratings.one") }) }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(t("feedback.commentLabel"))).toBeInTheDocument();
  });

  it("asks for a rating instead of calling the API when none is chosen", () => {
    render(<FeedbackForm token={TOKEN} googleReviewUrl={GOOGLE} />);

    fireEvent.click(screen.getByRole("button", { name: t("feedback.submit") }));

    expect(screen.getByRole("alert")).toHaveTextContent(t("feedback.errorRating"));
    expect(api.apiPost).not.toHaveBeenCalled();
  });

  it("posts the token and rating, then shows the shared Google link", async () => {
    render(<FeedbackForm token={TOKEN} googleReviewUrl={GOOGLE} />);

    fireEvent.click(screen.getByRole("radio", { name: /2 - Not great/ }));
    fireEvent.change(screen.getByLabelText(t("feedback.commentLabel")), {
      target: { value: "  Long wait  " },
    });
    fireEvent.click(screen.getByRole("button", { name: t("feedback.submit") }));

    expect(await screen.findByText(t("feedback.thankYouTitle"))).toBeInTheDocument();
    expect(api.apiPost).toHaveBeenCalledWith("/api/v1/feedback", {
      token: TOKEN,
      rating: 2,
      comment: "Long wait",
    });
    // A low rating still gets the review link: it is never filtered.
    expect(screen.getByRole("link", { name: t("feedback.googleReviewLink") })).toHaveAttribute(
      "href",
      GOOGLE,
    );
  });

  it("shows a generic error when the API fails", async () => {
    api.apiPost.mockResolvedValue({
      ok: false,
      status: 500,
      code: "INTERNAL_ERROR",
      message: "",
    });

    render(<FeedbackForm token={TOKEN} googleReviewUrl={null} />);

    fireEvent.click(screen.getByRole("radio", { name: /5 - Great/ }));
    fireEvent.click(screen.getByRole("button", { name: t("feedback.submit") }));

    expect(await screen.findByRole("alert")).toHaveTextContent(t("feedback.errorGeneric"));
  });
});
