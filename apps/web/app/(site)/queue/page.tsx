import { Message } from "@/lib/messages/customer";
import type { Metadata } from "next";

import { QueueJoin } from "@/components/queue/queue-join";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: t("queue.meta.title"),
  description: t("queue.meta.description"),
  path: "/queue",
});

/**
 * Walk-in queue (docs/SPEC.md §9): join, position, estimated wait and the
 * shop display screen. The estimate is always the server's.
 */
export default function QueuePage() {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-booking flex-1 flex-col gap-6 px-gutter py-8 sm:px-gutter-md sm:py-12"
    >
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {<Message id="queue.title" />}
        </h1>
        <p className="text-body text-muted-foreground">{<Message id="queue.intro" />}</p>
      </header>

      <QueueJoin />
    </main>
  );
}
