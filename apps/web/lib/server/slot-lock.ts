/**
 * In-process single-flight per key.
 *
 * Requests competing for the same barber and start time are serialized, so
 * only one of them loads availability and writes at a time: under a burst of
 * 50 holds for one slot this keeps the Supabase connection pool from being
 * swamped by identical reads.
 *
 * This is a contention optimization, not a correctness guarantee. It only
 * covers one Node process; the database exclusion constraint and the per-slot
 * advisory lock (migration 20261215090000) remain the real guards, so a
 * second server instance is still safe - just less quiet.
 */
const tails = new Map<string, Promise<void>>();

export async function withSlotLock<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  // The chain never rejects: each link resolves through release() in finally.
  const tail = previous.catch(() => {}).then(() => current);
  tails.set(key, tail);

  await previous.catch(() => {});

  try {
    return await run();
  } finally {
    release();
    if (tails.get(key) === tail) {
      tails.delete(key);
    }
  }
}
