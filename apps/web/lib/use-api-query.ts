"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { apiFetch } from "@/lib/api";
import {
  getQuerySnapshot,
  prefetchQuery,
  revalidateQuery,
  subscribeQuery,
  type QuerySnapshot,
} from "@/lib/query-cache";

const noopUnsubscribe = () => {};
const SERVER_SNAPSHOT: QuerySnapshot<never> = Object.freeze({ data: undefined, error: "", fetching: false, fetchedAt: 0 });

export type ApiQuery<T> = {
  /** Last value read for this path, shown at once on a revisit. */
  data: T | undefined;
  /** Latest read failure. May be set together with `data` (stale copy on screen). */
  error: string;
  /** Nothing to show yet and no failure: render a skeleton. */
  loading: boolean;
  /** A background refresh is running behind data already on screen. */
  refreshing: boolean;
  /**
   * Only with `keepPrevious`: `data` still belongs to the path asked for
   * before (a filter or page just changed) while the new one is read.
   */
  showingPrevious: boolean;
  /** Read again now (retry button, or after this screen wrote something). */
  reload: () => Promise<void>;
};

/**
 * Read a GET endpoint through the in-memory cache (lib/query-cache.ts):
 * cached data paints immediately, and every mount or path change still asks
 * the server. Pass null to hold off (for example until an id is known).
 */
export function useApiQuery<T>(path: string | null, options: { keepPrevious?: boolean } = {}): ApiQuery<T> {
  const subscribe = useCallback(
    (listener: () => void) => (path === null ? noopUnsubscribe : subscribeQuery(path, listener)),
    [path],
  );
  const snapshot = useSyncExternalStore(
    subscribe,
    () => getQuerySnapshot<T>(path),
    () => SERVER_SNAPSHOT as QuerySnapshot<T>,
  );

  useEffect(() => {
    if (path !== null) void revalidateQuery(path, () => apiFetch<T>(path));
  }, [path]);

  const reload = useCallback(() => (path === null ? Promise.resolve() : reloadApi(path)), [path]);

  // Remember the last value read under any path, so a list can stay on
  // screen (marked as previous) while a changed filter is being read.
  const [held, setHeld] = useState<{ path: string | null; data: T | undefined }>({ path, data: snapshot.data });
  if (snapshot.data !== undefined && (held.path !== path || held.data !== snapshot.data)) {
    setHeld({ path, data: snapshot.data });
  }
  const showingPrevious =
    Boolean(options.keepPrevious) && snapshot.data === undefined && held.data !== undefined && !snapshot.error;
  const data = showingPrevious ? held.data : snapshot.data;

  return {
    data,
    error: snapshot.error,
    loading: path !== null && data === undefined && !snapshot.error,
    refreshing: snapshot.fetching && data !== undefined,
    showingPrevious,
    reload,
  };
}

/**
 * Read `path` again now and publish it to whoever shows it. For retry
 * buttons and for re-reading after this screen saved something: it never
 * settles for a request that started earlier. Never rejects — a failure is
 * recorded on the query and shown by the screen.
 */
export function reloadApi(path: string): Promise<void> {
  return revalidateQuery(path, () => apiFetch<unknown>(path), { fresh: true });
}

/** Warm the cache for a screen the pointer or keyboard focus is heading to. */
export function prefetchApi(path: string): void {
  prefetchQuery(path, () => apiFetch<unknown>(path));
}
