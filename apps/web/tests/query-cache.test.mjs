import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

import {
  MAX_QUERY_ENTRIES,
  PREFETCH_FRESH_MS,
  clearQueryCache,
  getQuerySnapshot,
  invalidateQueries,
  prefetchQuery,
  queryCacheSize,
  revalidateQuery,
  subscribeQuery,
} from "../lib/query-cache.ts";

beforeEach(() => clearQueryCache());

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("a revisit sees the last value at once while the refresh runs", async () => {
  await revalidateQuery("/patients", async () => ["first"]);
  assert.deepEqual(getQuerySnapshot("/patients").data, ["first"]);

  const second = deferred();
  const refresh = revalidateQuery("/patients", () => second.promise);
  const during = getQuerySnapshot("/patients");
  assert.deepEqual(during.data, ["first"]);
  assert.equal(during.fetching, true);

  second.resolve(["second"]);
  await refresh;
  const after = getQuerySnapshot("/patients");
  assert.deepEqual(after.data, ["second"]);
  assert.equal(after.fetching, false);
  assert.ok(after.fetchedAt > 0);
});

test("concurrent reads of one key share a single request", async () => {
  let calls = 0;
  const gate = deferred();
  const fetcher = () => {
    calls += 1;
    return gate.promise;
  };
  const a = revalidateQuery("/dashboard", fetcher);
  const b = revalidateQuery("/dashboard", fetcher);
  assert.equal(a, b);
  gate.resolve({ ok: true });
  await a;
  assert.equal(calls, 1);
});

test("a failed first read is an error, never an empty result", async () => {
  await revalidateQuery("/notes", async () => {
    throw new Error("无法连接服务");
  });
  const snapshot = getQuerySnapshot("/notes");
  assert.equal(snapshot.data, undefined);
  assert.equal(snapshot.error, "无法连接服务");
  assert.equal(snapshot.fetching, false);
});

test("a failed refresh keeps the previous data and reports the failure", async () => {
  await revalidateQuery("/notes", async () => ["kept"]);
  await revalidateQuery("/notes", async () => {
    throw new Error("请求失败（502）");
  });
  const snapshot = getQuerySnapshot("/notes");
  assert.deepEqual(snapshot.data, ["kept"]);
  assert.equal(snapshot.error, "请求失败（502）");
});

test("starting a retry clears the old error until the new outcome is known", async () => {
  await revalidateQuery("/notes", async () => {
    throw new Error("first failure");
  });
  const gate = deferred();
  const retry = revalidateQuery("/notes", () => gate.promise);
  assert.equal(getQuerySnapshot("/notes").error, "");
  assert.equal(getQuerySnapshot("/notes").fetching, true);
  gate.resolve(["ok"]);
  await retry;
  assert.deepEqual(getQuerySnapshot("/notes").data, ["ok"]);
});

test("subscribers are told about every change and can unsubscribe", async () => {
  let notified = 0;
  const unsubscribe = subscribeQuery("/dashboard", () => {
    notified += 1;
  });
  await revalidateQuery("/dashboard", async () => 1);
  assert.equal(notified, 2); // fetching started, value arrived
  unsubscribe();
  await revalidateQuery("/dashboard", async () => 2);
  assert.equal(notified, 2);
});

test("a write drops screens nobody is showing but keeps the one on display", async () => {
  await revalidateQuery("/patients", async () => ["list"]);
  await revalidateQuery("/dashboard", async () => ({ counts: 1 }));
  const unsubscribe = subscribeQuery("/dashboard", () => {});

  invalidateQueries();

  assert.equal(getQuerySnapshot("/patients").data, undefined);
  assert.deepEqual(getQuerySnapshot("/dashboard").data, { counts: 1 });
  unsubscribe();
});

test("a read that started before a write is not stored for an unseen screen", async () => {
  const gate = deferred();
  const stale = revalidateQuery("/patients", () => gate.promise);
  invalidateQueries();
  gate.resolve(["pre-write"]);
  await stale;
  assert.equal(getQuerySnapshot("/patients").data, undefined);
  assert.equal(queryCacheSize(), 0);
});

test("logout empties the cache and notifies mounted screens", async () => {
  await revalidateQuery("/patients", async () => ["secret"]);
  let notified = 0;
  const unsubscribe = subscribeQuery("/patients", () => {
    notified += 1;
  });
  clearQueryCache();
  assert.equal(getQuerySnapshot("/patients").data, undefined);
  assert.equal(notified, 1);
  assert.equal(queryCacheSize(), 0);
  unsubscribe();
});

test("a response that lands after logout is discarded", async () => {
  const gate = deferred();
  const pending = revalidateQuery("/patients", () => gate.promise);
  clearQueryCache();
  gate.resolve(["late"]);
  await pending;
  assert.equal(getQuerySnapshot("/patients").data, undefined);
});

test("prefetch warms an unknown screen and skips a fresh one", async () => {
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return ["warm"];
  };
  prefetchQuery("/patients/1", fetcher);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.deepEqual(getQuerySnapshot("/patients/1").data, ["warm"]);

  const fetchedAt = getQuerySnapshot("/patients/1").fetchedAt;
  prefetchQuery("/patients/1", fetcher, fetchedAt + PREFETCH_FRESH_MS - 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);

  prefetchQuery("/patients/1", fetcher, fetchedAt + PREFETCH_FRESH_MS + 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 2);
});

test("a failed prefetch leaves no error behind for the real visit", async () => {
  prefetchQuery("/patients/2", async () => {
    throw new Error("offline");
  });
  await new Promise((resolve) => setImmediate(resolve));
  const snapshot = getQuerySnapshot("/patients/2");
  assert.equal(snapshot.error, "");
  assert.equal(snapshot.data, undefined);
  assert.equal(queryCacheSize(), 0);
});

test("the cache is bounded and evicts the least recently read idle entry", async () => {
  for (let index = 0; index < MAX_QUERY_ENTRIES + 5; index += 1) {
    await revalidateQuery(`/key/${index}`, async () => index);
  }
  assert.equal(queryCacheSize(), MAX_QUERY_ENTRIES);
  assert.equal(getQuerySnapshot("/key/0").data, undefined);
  assert.equal(getQuerySnapshot(`/key/${MAX_QUERY_ENTRIES + 4}`).data, MAX_QUERY_ENTRIES + 4);
});

test("a null key is an idle, empty query", () => {
  const snapshot = getQuerySnapshot(null);
  assert.equal(snapshot.data, undefined);
  assert.equal(snapshot.fetching, false);
});

test("a fresh reload waits out an earlier request and then reads again", async () => {
  const early = deferred();
  let calls = 0;
  const background = revalidateQuery("/encounter", () => {
    calls += 1;
    return early.promise;
  });
  const afterWrite = revalidateQuery(
    "/encounter",
    async () => {
      calls += 1;
      return ["after write"];
    },
    { fresh: true },
  );
  early.resolve(["before write"]);
  await background;
  await afterWrite;
  assert.equal(calls, 2);
  assert.deepEqual(getQuerySnapshot("/encounter").data, ["after write"]);
});

test("a reload never rejects; the failure is recorded on the query", async () => {
  await assert.doesNotReject(
    revalidateQuery(
      "/encounter",
      async () => {
        throw new Error("请求失败（500）");
      },
      { fresh: true },
    ),
  );
  assert.equal(getQuerySnapshot("/encounter").error, "请求失败（500）");
});
