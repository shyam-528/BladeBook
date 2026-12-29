import { Message } from "@/lib/messages/customer";
import type { Metadata } from "next";
import Link from "next/link";

import { FeedbackForm, FeedbackThanks } from "@/components/feedback/feedback-form";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";
import { getFeedbackPage } from "@/lib/server/feedback";
import { shop } from "@/lib/shop";

export const metadata: Metadata = {
  ...pageMetadata({
    title: t("feedback.meta.title"),
    description: t("feedback.meta.description"),
    path: "/feedback",
  }),
  // A private link is never indexed, whatever a crawler finds.
  robots: { index: false, follow: false },
};

/**
 * Private feedback page (Phase 7 T3, A15).
 *
 * The token in the path is a bearer credential: it resolves to exactly one
 * completed visit and nothing else. No sign-in is needed or possible here.
 * The rating form is the only UI in this task; a submitted visit shows the
 * thank-you state instead, with the same Google review link for everyone.
 */
export default async function FeedbackPage({ params }: PageProps<"/feedback/[token]">) {
  const { token } = await params;
  const result = await getFeedbackPage(token);

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-booking flex-1 flex-col gap-6 px-gutter py-8 sm:px-gutter-md sm:py-12"
    >
      {result.status === "ok" ? (
        result.data.alreadySubmitted ? (
          <FeedbackThanks googleReviewUrl={result.data.googleReviewUrl} alreadySubmitted={true} />
        ) : (
          <>
            <header className="flex flex-col gap-2">
              <h1 className="font-heading text-h1 text-foreground sm:text-display">
                {<Message id="feedback.title" />}
              </h1>
              <p className="text-body text-muted-foreground">
                {
                  <Message
                    id="feedback.intro"
                    values={{
                      name: result.data.firstName,
                      date: result.data.visitDate,
                    }}
                  />
                }
              </p>
            </header>

            <FeedbackForm token={token} googleReviewUrl={result.data.googleReviewUrl} />
          </>
        )
      ) : (
        <section aria-labelledby="feedback-invalid-heading" className="flex flex-col gap-3">
          <h1
            id="feedback-invalid-heading"
            className="font-heading text-h1 text-foreground sm:text-display"
          >
            {result.error.code === "FEEDBACK_LINK_INVALID" ? (
              <Message id="feedback.invalidTitle" />
            ) : (
              <Message id="feedback.errorTitle" />
            )}
          </h1>
          <p className="text-body text-muted-foreground">
            {result.error.code === "FEEDBACK_LINK_INVALID" ? (
              <Message id="feedback.invalidBody" values={{ phone: shop.phoneDisplay }} />
            ) : (
              <Message id="feedback.errorBody" />
            )}
          </p>
          <Link
            href="/"
            className="inline-flex min-h-touch w-fit items-center rounded-lg border border-ink px-4 py-2 text-label font-medium text-foreground underline underline-offset-4 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {<Message id="feedback.backHome" />}
          </Link>
        </section>
      )}
    </main>
  );
}
