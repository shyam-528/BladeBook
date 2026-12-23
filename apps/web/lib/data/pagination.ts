/**
 * Paging for PostgREST reads (docs/SPEC.md §10).
 *
 * PostgREST caps every response at the server's `max_rows` (1000 by default:
 * `supabase/config.toml`, and the same default on hosted Supabase). A plain
 * query therefore returns at most one page and silently drops the rest - for
 * money totals and commission that means understated numbers, never an error.
 * Any read whose row count can grow past one page must page with `.range()`.
 *
 * The caller supplies a `read(offset, limit)` that applies its filters and
 * `.range(offset, offset + limit - 1)` to an ordered query (a stable order is
 * required, or pages can repeat or skip rows).
 */

/** The PostgREST page size; also the server's default row limit. */
export const POSTGREST_PAGE_SIZE = 1000;

/** A 366-day range of one shop fits well inside this; fail, never truncate. */
export const MAX_PAGES = 50;

export interface PageResult<T> {
  data: T[] | null;
  error: unknown;
}

/**
 * Reads every page of a query.
 *
 * The offset advances by the rows actually received, not by the requested
 * limit, so a deployment with a lower `max_rows` than POSTGREST_PAGE_SIZE still
 * reads every row. A page shorter than the limit is not trusted as the last
 * page for the same reason; the loop ends on the first empty page.
 *
 * Returns null on a query error or when the result would exceed MAX_PAGES, so
 * the caller shows an error instead of a silently partial total.
 */
export async function readAllPages<T>(
  read: (offset: number, limit: number) => PromiseLike<PageResult<T>>,
  options: { pageSize?: number; maxPages?: number } = {},
): Promise<T[] | null> {
  const pageSize = options.pageSize ?? POSTGREST_PAGE_SIZE;
  const maxPages = options.maxPages ?? MAX_PAGES;
  const rows: T[] = [];
  let offset = 0;

  for (let page = 0; page < maxPages; page += 1) {
    const { data, error } = await read(offset, pageSize);

    if (error) {
      return null;
    }

    const batch = data ?? [];

    rows.push(...batch);

    if (batch.length === 0) {
      return rows;
    }

    offset += batch.length;
  }

  return null;
}
