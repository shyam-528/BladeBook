"use client";

import { useEffect, useRef, useState } from "react";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { apiPost } from "@/lib/api-client";
import { MAX_FEEDBACK_COMMENT_LENGTH } from "@/lib/automation/retention";
import { useT } from "@/lib/messages/customer";
import type { SubmittedFeedback } from "@/lib/server/feedback";

/**
 * Private feedback form (Phase 7 T3, A15/A16).
 *
 * The token is the only credential; nothing here is derived from it. On success
 * the form is replaced by the thank-you state, which offers the same Google
 * review link to every rating - never filtered by what the customer chose and
 * never rewarded (docs/SPEC.md §7).
 */

const RATING_LABEL_KEYS = [
  "feedback.ratings.one",
  "feedback.ratings.two",
  "feedback.ratings.three",
  "feedback.ratings.four",
  "feedback.ratings.five",
] as const;

export interface FeedbackFormProps {
  token: string;
  googleReviewUrl: string | null;
}

export function FeedbackThanks({
  googleReviewUrl,
  alreadySubmitted,
  focusOnMount = false,
}: {
  googleReviewUrl: string | null;
  alreadySubmitted: boolean;
  /** True right after a submit: move focus so the result is announced. */
  focusOnMount?: boolean;
}) {
  const t = useT();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (focusOnMount) {
      heading.current?.focus();
    }
  }, [focusOnMount]);

  return (
    <section aria-labelledby="feedback-thanks-heading" className="flex flex-col gap-4">
      <h2
        id="feedback-thanks-heading"
        ref={heading}
        tabIndex={-1}
        className="font-heading text-h2 text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {t("feedback.thankYouTitle")}
      </h2>
      <p className="text-body text-muted-foreground">
        {alreadySubmitted ? t("feedback.alreadySubmitted") : t("feedback.thankYouBody")}
      </p>

      {googleReviewUrl !== null ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
          <h3 className="font-heading text-h3 text-foreground">
            {t("feedback.googleReviewHeading")}
          </h3>
          <p className="text-small text-muted-foreground">{t("feedback.googleReviewBody")}</p>
          <a
            href={googleReviewUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-touch w-fit items-center rounded-lg border border-ink px-4 py-2 text-label font-medium text-foreground underline underline-offset-4 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("feedback.googleReviewLink")}
          </a>
        </div>
      ) : null}
    </section>
  );
}

export function FeedbackForm({ token, googleReviewUrl }: FeedbackFormProps) {
  const t = useT();
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<SubmittedFeedback | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (submitted !== null) {
    return (
      <FeedbackThanks
        googleReviewUrl={submitted.googleReviewUrl ?? googleReviewUrl}
        alreadySubmitted={submitted.alreadySubmitted}
        focusOnMount
      />
    );
  }

  async function submit() {
    if (rating === null) {
      setError(t("feedback.errorRating"));
      return;
    }

    if (comment.trim().length > MAX_FEEDBACK_COMMENT_LENGTH) {
      setError(t("feedback.errorComment", { max: MAX_FEEDBACK_COMMENT_LENGTH }));
      return;
    }

    setSubmitting(true);
    setError(null);

    const result = await apiPost<SubmittedFeedback>("/api/v1/feedback", {
      token,
      rating,
      ...(comment.trim().length > 0 ? { comment: comment.trim() } : {}),
    });

    setSubmitting(false);

    if (result.ok) {
      setSubmitted(result.data);
      return;
    }

    if (result.code === "RATE_LIMITED") {
      setError(t("feedback.errorRateLimited"));
    } else if (result.code === "VALIDATION_ERROR") {
      setError(t("feedback.errorRating"));
    } else {
      setError(t("feedback.errorGeneric"));
    }
  }

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="text-label font-medium text-foreground">
          {t("feedback.ratingLegend")}
        </legend>
        <p id="feedback-rating-hint" className="text-small text-muted-foreground">
          {t("feedback.ratingHint")}
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
          {RATING_LABEL_KEYS.map((labelKey, index) => {
            const value = index + 1;

            return (
              <label
                key={value}
                className="flex min-h-touch cursor-pointer items-center gap-3 rounded-lg border border-input bg-background px-3 py-2 text-base text-foreground transition-colors duration-[var(--duration-fast)] has-[:checked]:border-ink has-[:checked]:bg-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring"
              >
                <input
                  type="radio"
                  name="rating"
                  value={value}
                  checked={rating === value}
                  onChange={() => setRating(value)}
                  aria-describedby="feedback-rating-hint"
                  className="size-4 accent-current"
                />
                <span>{t("feedback.ratingLabel", { value, label: t(labelKey) })}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-col gap-2">
        <label htmlFor="feedback-comment" className="text-label font-medium text-foreground">
          {t("feedback.commentLabel")}
        </label>
        <textarea
          id="feedback-comment"
          rows={4}
          maxLength={MAX_FEEDBACK_COMMENT_LENGTH}
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder={t("feedback.commentPlaceholder")}
          aria-describedby="feedback-comment-hint"
          className="flex min-h-touch w-full rounded-lg border border-input bg-background px-3 py-2 text-base text-foreground transition-colors duration-[var(--duration-fast)] placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
        <p id="feedback-comment-hint" className="text-small text-muted-foreground">
          {t("feedback.commentHint", { max: MAX_FEEDBACK_COMMENT_LENGTH })}
        </p>
      </div>

      {error !== null ? (
        <Alert variant="destructive">
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      ) : null}

      <Button type="submit" disabled={submitting} aria-busy={submitting} className="w-fit">
        {submitting ? <Spinner label="" /> : null}
        {submitting ? t("feedback.submitting") : t("feedback.submit")}
      </Button>
    </form>
  );
}
