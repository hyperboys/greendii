const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), test = require("node:test");
const vm = require("node:vm"), ts = require("typescript");

class TestElement {
  constructor(link) { this.link = link; }
  closest(selector) { return selector === "#accounting-sidebar a[href]" ? this.link : null; }
}

function load() {
  const filename = path.join(__dirname, "..", "src", "lib", "busy-indicator.ts"), module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, URL, Request, Element: TestElement, setTimeout, clearTimeout }, { filename });
  return module.exports;
}
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

test("busy popup tracks API writes until they settle, including failures", async () => {
  const busy = load();
  let notified = 0;
  busy.subscribeBusy(() => notified++);
  let resolve, reject;
  const fetcher = (_input, init) => new Promise((ok, fail) => init?.method === "PUT" ? (reject = fail) : (resolve = ok));
  const tracked = busy.withBusyTracking(fetcher);

  void tracked("/api/ap/contractor-payments", { method: "POST" });
  void tracked("/api/ap/contractor-payments/1", { method: "PUT" }).catch(() => undefined);
  assert.equal(busy.getBusyState().saving, true);
  resolve({ ok: true });
  await tick();
  assert.equal(busy.getBusyState().saving, true, "stays open while another write is pending");
  reject(new Error("failed"));
  await tick();
  assert.equal(busy.getBusyState().saving, false);
  assert.equal(notified, 2);
});

test("busy popup ignores reads and background or session writes", () => {
  const busy = load();
  assert.equal(busy.isBusyWrite("/api/ap/contractor-payments"), false);
  assert.equal(busy.isBusyWrite("/api/upload", { method: "POST" }), true);
  assert.equal(busy.isBusyWrite("/api/accounting-notifications/read-all", { method: "PATCH" }), false);
  assert.equal(busy.isBusyWrite("/api/auth/login", { method: "POST" }), false);
  assert.equal(busy.isBusyWrite("https://example.com/api/ar/invoices", { method: "post" }), true);
});

test("navigation started by a save keeps the popup open until the next page clears it", async () => {
  const busy = load();
  const pushed = [];
  const push = busy.withNavigationTracking(href => pushed.push(href));
  push("/ap/contractor-payments/x");
  assert.equal(busy.getBusyState().navigating, false, "plain navigation does not open the popup");

  let finish;
  const save = busy.trackBusyWork(new Promise(resolve => { finish = resolve; }));
  finish({ id: "1" });
  await save;
  push("/ap/contractor-payments/1");
  await tick();
  assert.deepEqual({ ...busy.getBusyState() }, { saving: false, navigating: true });
  busy.clearNavigationPending();
  assert.deepEqual({ ...busy.getBusyState() }, { saving: false, navigating: false });
  assert.deepEqual([...pushed], ["/ap/contractor-payments/x", "/ap/contractor-payments/1"]);
});

test("sidebar navigation tracks different paths and query tabs but ignores non-navigation clicks", () => {
  const busy = load();
  const current = "https://example.com/ap/vouchers?tab=po";
  const link = { href: "/ap/vouchers?tab=ps", target: "", hasAttribute: () => false };
  const event = { target: new TestElement(link), button: 0 };

  busy.trackSidebarNavigation(event, current);
  assert.equal(busy.getBusyState().navigating, true);
  busy.clearNavigationPending();
  link.href = "/dashboard";
  busy.trackSidebarNavigation(event, current);
  assert.equal(busy.getBusyState().navigating, true);
  busy.clearNavigationPending();

  for (const changes of [
    { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true },
    { button: 1 }, { defaultPrevented: true }, { target: new TestElement(null) },
  ]) {
    busy.trackSidebarNavigation({ ...event, ...changes }, current);
    assert.equal(busy.getBusyState().navigating, false);
  }
  for (const changes of [
    { href: current }, { href: `${current}#section` },
    { href: "https://other.example/dashboard" }, { target: "_blank" },
    { hasAttribute: name => name === "download" },
  ]) {
    const otherLink = { ...link, ...changes };
    busy.trackSidebarNavigation({ ...event, target: new TestElement(otherLink) }, current);
    assert.equal(busy.getBusyState().navigating, false);
  }
});

test("overlay clears menu loading on path or query change", () => {
  const busy = load();
  const filename = path.join(__dirname, "..", "src", "components", "busy-overlay.tsx");
  const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} }, effects = [];
  let clickListener;
  let pathname = "/ap/vouchers", search = "tab=po";
  const imports = {
    react: {
      useEffect: (callback, deps) => effects.push({ callback, deps }),
      useState: () => [false, () => {}],
      useSyncExternalStore: (_subscribe, getState) => getState(),
    },
    "next/navigation": {
      usePathname: () => pathname,
      useSearchParams: () => new URLSearchParams(search),
      useRouter: () => ({}),
    },
    "@/lib/busy-indicator": busy,
  };
  vm.runInNewContext(code, {
    module, exports: module.exports,
    URLSearchParams,
    window: { location: { href: "https://example.com/ap/vouchers?tab=po" } },
    document: {
      addEventListener(name, listener, capture) { assert.equal(name, "click"); assert.equal(capture, true); clickListener = listener; },
      removeEventListener(name, listener, capture) { assert.equal(name, "click"); assert.equal(listener, clickListener); assert.equal(capture, true); clickListener = null; },
    },
    require: name => Object.hasOwn(imports, name) ? imports[name] : require(name),
  }, { filename });
  const render = () => { effects.length = 0; module.exports.BusyOverlay(); return effects.find(effect => effect.deps?.length === 2); };
  let routeEffect = render();
  assert.deepEqual([...routeEffect.deps], [pathname, search]);
  const cleanupClick = effects[1].callback();
  const link = { href: "/ap/vouchers?tab=ps", target: "", hasAttribute: () => false };
  clickListener({ target: new TestElement(link), button: 0 });
  assert.equal(busy.getBusyState().navigating, true);
  search = "tab=ps";
  routeEffect = render();
  assert.deepEqual([...routeEffect.deps], [pathname, search]);
  routeEffect.callback();
  assert.equal(busy.getBusyState().navigating, false);
  busy.markNavigationPending();
  pathname = "/dashboard"; search = "";
  routeEffect = render();
  routeEffect.callback();
  assert.equal(busy.getBusyState().navigating, false);
  cleanupClick();
  assert.equal(clickListener, null);
});
