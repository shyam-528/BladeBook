import { Message } from "@/lib/messages/customer";
import type { Metadata } from "next";

import { QueueDisplay } from "@/components/queue/queue-display";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: t("queue.display.meta.title"),
  description: t("queue.display.meta.description"),
  path: "/queue/display",
});

/**
 * Shop display screen (docs/UX-JOURNEYS.md §5.2): the 16:9 ticket board for
 * the TV in the shop. Ticket numbers only, large type, auto-refreshing.
 */
export default function QueueDisplayPage() {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-content flex-1 flex-col gap-6 px-gutter py-8 sm:px-gutter-md sm:py-12"
    >
      <h1 className="font-heading text-h1 text-foreground">
        {<Message id="queue.display.title" />}
      </h1>
      <QueueDisplay />
    </main>
  );
}
