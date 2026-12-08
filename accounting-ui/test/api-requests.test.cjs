const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function fixture(browser = true) {
  const calls = [];
  let token = "session-a", clock = 0;
  const module = { exports: {} };
  const filename = path.join(__dirname, "..", "src", "lib", "api.ts");
  const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  vm.runInNewContext(code, {
    module, exports: module.exports, URLSearchParams, Date: { now: () => clock },
    ...(browser ? { window: {}, localStorage: { getItem: () => token } } : {}),
    fetch: (endpoint, options) => new Promise((resolve, reject) => {
      calls.push({ endpoint, options, reject,
        finish: (data, ok = true) => resolve({ ok, status: ok ? 200 : 503, json: async () => data }) });
    }),
  });
  return { api: module.exports, calls, setToken: value => { token = value; }, advance: ms => { clock += ms; } };
}

test("Concurrent identical Accounting reads make one request; completed reads always fetch again", async () => {
  const { api, calls } = fixture();
  const first = api.ArApi.getInvoices();
  const second = api.ArApi.getInvoices();
  assert.equal(calls.length, 1);
  calls[0].finish([{ id: "iv" }]);
  assert.deepEqual(await first, await second);
  const fresh = api.ArApi.getInvoices();
  assert.equal(calls.length, 2);
  calls[1].finish([{ id: "updated" }]);
  assert.equal((await fresh)[0].id, "updated");
});

test("Different queries and sessions never share reads", async () => {
  const { api, calls, setToken } = fixture();
  const reads = [api.ArApi.getInvoices({ q: "a" }), api.ArApi.getInvoices({ q: "b" })];
  setToken("session-b");
  reads.push(api.ArApi.getInvoices({ q: "a" }));
  assert.equal(calls.length, 3);
  assert.notDeepEqual(calls[0].options.headers, calls[2].options.headers);
  calls.forEach(call => call.finish([]));
  await Promise.all(reads);
});

test("Sales dropdown explicitly requests newest-created order from the master API", async () => {
  const { api, calls } = fixture();
  const read = api.MasterApi.getSales();
  assert.equal(calls[0].endpoint, "/api/account-sales?sort=newest");
  calls[0].finish([{ id: "newest" }, { id: "older" }]);
  assert.deepEqual((await read).map(row => row.id), ["newest", "older"]);
});

test("Failed shared reads notify all callers and permit retry", async () => {
  for (const networkError of [false, true]) {
    const { api, calls } = fixture();
    const outcomes = Promise.allSettled([api.apiFetch("/api/test"), api.apiFetch("/api/test")]);
    assert.equal(calls.length, 1);
    if (networkError) calls[0].reject(new Error("Network unavailable"));
    else calls[0].finish({ message: "Database unavailable" }, false);
    for (const result of await outcomes) {
      assert.equal(result.status, "rejected");
      assert.match(result.reason.message, /unavailable/);
    }
    const retry = api.apiFetch("/api/test");
    assert.equal(calls.length, 2);
    calls[1].finish([]);
    await retry;
  }
});

test("Writes are never shared and separate reads before, during and after a save", async () => {
  const { api, calls } = fixture();
  const before = api.apiFetch("/api/test");
  const save = api.apiFetch("/api/test", { method: "POST", body: "{}" });
  const during = api.apiFetch("/api/test");
  const anotherSave = api.apiFetch("/api/test", { method: "POST", body: "{}" });
  assert.equal(calls.length, 4);
  calls[1].finish({ id: "saved" });
  await save;
  const after = api.apiFetch("/api/test");
  assert.equal(calls.length, 5);
  calls[0].finish({ version: "old" });
  await before;
  const sharedAfter = api.apiFetch("/api/test");
  assert.equal(calls.length, 5, "old reads must not remove newer in-flight reads");
  calls[2].finish({ version: "during" });
  calls[3].finish({});
  calls[4].finish({ version: "new" });
  await Promise.all([during, anotherSave, after, sharedAfter]);
});

test("Custom requests, abortable reads and server-side calls stay independent", async () => {
  for (const browser of [false, true]) {
    const { api, calls } = fixture(browser);
    const options = browser ? { signal: new AbortController().signal } : undefined;
    const first = api.apiFetch("/api/test", options);
    const second = api.apiFetch("/api/test", options);
    assert.equal(calls.length, 2);
    calls.forEach(call => call.finish([]));
    await Promise.all([first, second]);
  }
});

test("A failed write also releases reads started while it was pending", async () => {
  const { api, calls } = fixture();
  const save = api.apiFetch("/api/test", { method: "PUT", body: "{}" });
  const outcome = Promise.allSettled([save]);
  const during = api.apiFetch("/api/test");
  calls[0].finish({ message: "Save unavailable" }, false);
  assert.equal((await outcome)[0].status, "rejected");
  const retryRead = api.apiFetch("/api/test");
  assert.equal(calls.length, 3);
  calls[1].finish({ version: "during" });
  calls[2].finish({ version: "current" });
  await Promise.all([during, retryRead]);
});

test("Prefetched reads are reused once by the next page, expire, and are discarded by writes", async () => {
  const { api, calls, advance } = fixture();
  api.prefetchApiReads(() => api.apiFetch("/api/doc"), () => api.apiFetch("/api/approval"));
  assert.equal(calls.length, 2);
  calls[0].finish({ id: "doc" });
  calls[1].finish({ id: "approval" });
  await new Promise(resolve => setImmediate(resolve));
  api.prefetchApiReads(() => api.apiFetch("/api/approval"));
  assert.equal(calls.length, 2, "prefetching again keeps the unused prefetched read");
  assert.equal((await api.apiFetch("/api/doc")).id, "doc");
  assert.equal((await api.apiFetch("/api/approval")).id, "approval");
  assert.equal(calls.length, 2);
  const fresh = api.apiFetch("/api/doc");
  assert.equal(calls.length, 3, "a prefetched result is handed out only once");
  calls[2].finish({});
  await fresh;

  api.prefetchApiReads(() => api.apiFetch("/api/doc"));
  calls[3].finish({ version: "old" });
  await new Promise(resolve => setImmediate(resolve));
  advance(10_000);
  const expired = api.apiFetch("/api/doc");
  assert.equal(calls.length, 5, "expired prefetches are not used");
  calls[4].finish({});
  await expired;

  api.prefetchApiReads(() => api.apiFetch("/api/doc"));
  calls[5].finish({ version: "before-save" });
  await new Promise(resolve => setImmediate(resolve));
  const save = api.apiFetch("/api/doc", { method: "PUT", body: "{}" });
  calls[6].finish({});
  await save;
  const afterSave = api.apiFetch("/api/doc");
  assert.equal(calls.length, 8, "writes discard prefetched reads");
  calls[7].finish({ version: "after-save" });
  assert.equal((await afterSave).version, "after-save");
});

test("Failed prefetches are not unhandled and later reads retry", async () => {
  const { api, calls } = fixture();
  api.prefetchApiReads(() => api.apiFetch("/api/doc"));
  calls[0].finish({ message: "Unavailable" }, false);
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(api.apiFetch("/api/doc"), /Unavailable/);
  const retry = api.apiFetch("/api/doc");
  assert.equal(calls.length, 2);
  calls[1].finish({});
  await retry;
});