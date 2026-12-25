/**
 * In-memory cache for read requests, so a screen you return to paints at
 * once from what was last read and then refreshes itself in the background.
 *
 * Boundaries, deliberately narrow:
 * - Memory only. Nothing is written to localStorage, IndexedDB or the
 *   service worker, so clinical data never reaches disk through this cache.
 *   A full reload, a 401 redirect and logout all empty it.
 * - Every mount still revalidates. The cache changes WHEN content appears,
 *   never whether the server is asked.
 * - A failed refresh keeps the previous data but records the error, so the
 *   screen can say the copy on display could not be refreshed. A read
 *   failure is never presented as "nothing there".
 * - After any successful write, entries no screen is showing are dropped:
 *   the next visit reads fresh instead of flashing pre-write content.
 */

export type QuerySnapshot<T> = {
  /** Last successfully read value; undefined until the first success. */
  data: T | undefined;
  /** Message of the latest failed read; cleared when a new read starts. */
  error: string;
  /** True while a request for this key is in flight. */
  fetching: boolean;
  /** Date.now() of the last successful read, 0 if none. */
  fetchedAt: number;
};

type Listener = () => void;

const EMPTY: QuerySnapshot<never> = Object.freeze({ data: undefined, error: "", fetching: false, fetchedAt: 0 });

/** Upper bound on remembered screens; the least recently read idle entry goes first. */
export const MAX_QUERY_ENTRIES = 100;

/** A hover prefetch is skipped when the entry was read this recently. */
export const PREFETCH_FRESH_MS = 10_000;

const snapshots = new Map<string, QuerySnapshot<unknown>>();
const listeners = new Map<string, Set<Listener>>();
const inflight = new Map<string, Promise<void>>();
// Bumped by every invalidation and clear. A response that started before the
// bump describes pre-write (or pre-logout) state and is not stored for a
// screen nobody is looking at.
let epoch = 0;

function publish(key: string, next: QuerySnapshot<unknown> | null) {
  if (next === null) snapshots.delete(key);
  else {
    // Re-insert so Map order tracks recency for eviction.
    snapshots.delete(key);
    snapshots.set(key, next);
  }
  for (const listener of listeners.get(key) ?? []) listener();
}

function hasListeners(key: string) {
  return (listeners.get(key)?.size ?? 0) > 0;
}

function evictIfNeeded() {
  if (snapshots.size <= MAX_QUERY_ENTRIES) return;
  for (const key of snapshots.keys()) {
    if (snapshots.size <= MAX_QUERY_ENTRIES) return;
    if (hasListeners(key) || inflight.has(key)) continue;
    snapshots.delete(key);
  }
}

export function getQuerySnapshot<T>(key: string | null): QuerySnapshot<T> {
  if (key === null) return EMPTY;
  return (snapshots.get(key) as QuerySnapshot<T> | undefined) ?? EMPTY;
}

export function subscribeQuery(key: string, listener: Listener): () => void {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (!set.size) listeners.delete(key);
  };
}

/**
 * Read `key` through `fetcher` and publish the outcome. Concurrent calls for
 * the same key share one request. `silent` (used by prefetch) does not
 * record a failure: nobody asked to see that screen yet. `fresh` (used after
 * this screen wrote something) refuses to be answered by a request that was
 * already in flight, because that one may describe the state before the
 * write: it waits for it and then reads again. Never rejects.
 */
export function revalidateQuery<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: { silent?: boolean; fresh?: boolean } = {},
): Promise<void> {
  const pending = inflight.get(key);
  if (pending) {
    if (!options.fresh) return pending;
    return pending.then(() => revalidateQuery(key, fetcher, { silent: options.silent }));
  }
  const startedIn = epoch;
  const before = getQuerySnapshot<T>(key);
  publish(key, { ...before, error: "", fetching: true });
  const request = fetcher()
    .then(
      (data) => {
        inflight.delete(key);
        if (startedIn !== epoch && !hasListeners(key)) {
          publish(key, null);
          return;
        }
        publish(key, { data, error: "", fetching: false, fetchedAt: Date.now() });
        evictIfNeeded();
      },
      (reason: unknown) => {
        inflight.delete(key);
        const current = getQuerySnapshot<T>(key);
        if (startedIn !== epoch && !hasListeners(key)) {
          publish(key, null);
          return;
        }
        if (options.silent && current.data === undefined && !hasListeners(key)) {
          publish(key, null);
          return;
        }
        publish(key, {
          ...current,
          error: options.silent ? "" : reason instanceof Error ? reason.message : "读取失败",
          fetching: false,
        });
      },
    );
  inflight.set(key, request);
  return request;
}

/** Warm a screen the user is about to open (link hover or focus). */
export function prefetchQuery<T>(key: string, fetcher: () => Promise<T>, now: number = Date.now()): void {
  const current = getQuerySnapshot<T>(key);
  if (current.fetching) return;
  if (current.data !== undefined && now - current.fetchedAt < PREFETCH_FRESH_MS) return;
  void revalidateQuery(key, fetcher, { silent: true });
}

/**
 * Called after every successful write. Screens currently on display keep
 * what they show (they reload themselves after their own writes); every
 * other entry is dropped so its next visit reads fresh.
 */
export function invalidateQueries(): void {
  epoch += 1;
  for (const key of [...snapshots.keys()]) {
    if (!hasListeners(key)) snapshots.delete(key);
  }
}

/** Logout: forget everything and tell any mounted screen. */
export function clearQueryCache(): void {
  epoch += 1;
  inflight.clear();
  for (const key of [...snapshots.keys()]) publish(key, null);
}

/** Test and diagnostics helper. */
export function queryCacheSize(): number {
  return snapshots.size;
}
