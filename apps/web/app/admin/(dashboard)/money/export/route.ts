import { connection } from "next/server";

import { requireAdminArea } from "@/lib/admin/auth";
import { MAX_MONEY_RANGE_DAYS, parseMoneyRange } from "@/lib/admin/money";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import { todayKey } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { exportMoneyCsv } from "@/lib/server/admin-money";

/**
 * GET /admin/money/export?from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * The CSV download of the Money area (docs/UX-JOURNEYS.md §6.5). It is a route
 * handler, not a page, so it re-runs the same server guard itself: the role is
 * resolved from the database, never from the query.
 *
 * The file is generated on the server from stored rows (integer paise,
 * escaped by lib/admin/money-csv.ts, no tokens, masked mobiles) and the export
 * is audit-logged. An invalid range answers 400 instead of exporting a guess.
 */
export async function GET(request: Request): Promise<Response> {
  // Never prerender a download: it depends on the session cookie and the query.
  await connection();

  const actor = await requireAdminArea("money");
  const params = new URL(request.url).searchParams;
  const today = todayKey(SHOP_TIME_ZONE);
  const range = parseMoneyRange(
    params.get("from") ?? undefined,
    params.get("to") ?? undefined,
    today,
  );

  if (range.problem !== null) {
    return new Response(
      range.problem === "order"
        ? t("admin.money.range.order")
        : t("admin.money.range.tooLong", { max: MAX_MONEY_RANGE_DAYS }),
      {
        status: 400,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      },
    );
  }

  const result = await exportMoneyCsv(actor, range.from, range.to);

  if (result.status === "error") {
    return new Response(t("admin.money.states.errorDescription"), {
      status: result.error.status,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  return new Response(result.data.csv, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${result.data.filename}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
