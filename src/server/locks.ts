import { prisma } from "@/lib/prisma";

/** Namespace for our advisory locks so they never collide with other apps' keys. */
const LOCK_NAMESPACE = 7311;
/** How long a caller waits for a busy lock before giving up. */
const LOCK_WAIT_SECONDS = 20;
/** Upper bound for holding a lock (submit + 504 confirmation fits well inside). */
const LOCK_HOLD_MS = 45_000;

export class LockTimeoutError extends Error {
  constructor(key: string) {
    super(`Timed out waiting for lock "${key}".`);
    this.name = "LockTimeoutError";
  }
}

function isLockTimeout(err: unknown): boolean {
  // Postgres 55P03 = lock_not_available (raised when lock_timeout elapses).
  const text = err instanceof Error ? err.message : String(err);
  return text.includes("55P03") || /lock timeout/i.test(text);
}

/**
 * Runs `fn` while holding the first free Postgres transaction-scoped advisory
 * lock among `keys` (tried in random order); if all are busy, waits on one.
 *
 * Works across every serverless instance because the lock lives in Postgres,
 * and is released automatically when the transaction ends — including when the
 * function crashes or times out. Uses `pg_advisory_xact_lock`, which is safe
 * behind Neon's PgBouncer transaction pooler (session locks are not).
 */
export async function withFirstAvailableLock<T>(
  keys: string[],
  fn: (key: string) => Promise<T>
): Promise<T> {
  if (keys.length === 0) throw new Error("withFirstAvailableLock needs at least one key.");
  const order = [...keys].sort(() => Math.random() - 0.5);

  try {
    return await prisma.$transaction(
      async (tx) => {
        for (const key of order) {
          const rows = await tx.$queryRaw<{ locked: boolean }[]>`
            SELECT pg_try_advisory_xact_lock(${LOCK_NAMESPACE}::int, hashtext(${key})) AS locked`;
          if (rows[0]?.locked) return fn(key);
        }

        const key = order[0];
        await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${LOCK_WAIT_SECONDS}s'`);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE}::int, hashtext(${key}))`;
        return fn(key);
      },
      { maxWait: 10_000, timeout: LOCK_HOLD_MS }
    );
  } catch (err) {
    if (isLockTimeout(err)) throw new LockTimeoutError(order.join(","));
    throw err;
  }
}

/** Runs `fn` while holding one named advisory lock. */
export function withAdvisoryLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  return withFirstAvailableLock([key], () => fn());
}
