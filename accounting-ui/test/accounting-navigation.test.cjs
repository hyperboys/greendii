const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

function load(relativePath, imports = {}, globals = {}) {
  const filename = path.join(__dirname, "..", "src", ...relativePath);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }, fileName: filename,
  }).outputText;
  const result = { exports: {} };
  vm.runInNewContext(source, {
    exports: result.exports, module: result, ...globals,
    require: name => Object.hasOwn(imports, name) ? imports[name] : require(name),
  }, { filename });
  return result.exports;
}

const navigation = load(["lib", "accounting-navigation.ts"]);
const dates = load(["lib", "accounting-date.ts"]);
const policy = load(["lib", "accounting-access.ts"], { "./api": {} });
const fullAccess = {
  allowed: true, isAdmin: true, role: { id: "test", name: "Test" },
  permissions: ["ar", "ap", "inventory", "master", "reports"].map(module => `${module}.view`),
};

test("Every sidebar tab supports direct URLs and defaults to the first section", () => {
  for (const tabs of [navigation.invoiceTabs, navigation.payableTabs, navigation.inventoryTabs, navigation.masterTabs, navigation.reportTabs]) {
    for (const tab of tabs) assert.equal(navigation.selectedTab(tabs, tab.id), tab.id);
    assert.equal(navigation.selectedTab(tabs), tabs[0].id);
    assert.equal(navigation.selectedTab(tabs, "unknown"), tabs[0].id);
    assert.equal(navigation.selectedTab(tabs, ["suppliers", "customers"]), tabs[0].id);
  }
});

test("Header period initializes after mount, follows the clock and cleans up refresh listeners", () => {
  const states = [], effects = [], listeners = new Map();
  let cursor = 0, tick, cleared;
  let now = new Date("2026-11-30T16:59:59Z");
  const { AppShell } = load(["components", "app-shell.tsx"], {
    react: {
      ...React,
      useRef: () => ({ current: null }),
      useState(initial) {
        const index = cursor++;
        if (!(index in states)) states[index] = initial;
        return [states[index], value => { states[index] = value; }];
      },
      useEffect: callback => effects.push(callback),
    },
    "next/navigation": { usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams(), useRouter: () => ({}) },
    "next/link": { default: ({ children, ...props }) => React.createElement("a", props, children) },
    "next/image": { default: props => React.createElement("img", props) },
    "@/components/auth-guard": { AuthGuard: ({ children }) => children },
    "@/lib/auth": { getStoredUser: () => ({ username: "Test" }) },
    "@/components/accounting-access-provider": { useAccountingAccess: () => fullAccess },
    "@/lib/accounting-access": policy,
    "@/lib/accounting-navigation": navigation,
    "@/lib/accounting-date": { formatAccountingPeriod: () => dates.formatAccountingPeriod(now) },
  }, {
    window: {
      setInterval(callback, delay) { tick = callback; assert.equal(delay, 60_000); return 42; },
      clearInterval: id => { cleared = id; },
      addEventListener: (name, callback) => listeners.set(name, callback),
      removeEventListener(name, callback) { assert.equal(listeners.get(name), callback); listeners.delete(name); },
    },
  });
  const render = () => { cursor = 0; return renderToStaticMarkup(AppShell({ children: "Page" })); };
  assert.doesNotMatch(render(), /กันยายน 2569|พฤศจิกายน 2569/);
  const cleanup = effects[0]();
  assert.match(render(), /พฤศจิกายน 2569/);
  now = new Date("2026-11-30T17:00:00Z");
  tick();
  assert.match(render(), /ธันวาคม 2569/);
  now = new Date("2026-12-31T17:00:00Z");
  listeners.get("focus")();
  assert.match(render(), /มกราคม 2570/);
  cleanup();
  assert.equal(cleared, 42);
  assert.equal(listeners.size, 0);
});

test("Sidebar groups are accessible, highlight query/detail routes and respect permissions", () => {
  let pathname = "/master";
  let query = "tab=suppliers";
  let access = fullAccess;
  const { AppShell } = load(["components", "app-shell.tsx"], {
    "next/navigation": { usePathname: () => pathname, useSearchParams: () => new URLSearchParams(query), useRouter: () => ({}) },
    "next/link": { default: ({ href, children, ...props }) => React.createElement("a", { href, ...props }, children) },
    "next/image": { default: props => React.createElement("img", props) },
    "@/components/auth-guard": { AuthGuard: ({ children }) => children },
    "@/lib/auth": { getStoredUser: () => ({ username: "Test" }) },
    "@/components/accounting-access-provider": { useAccountingAccess: () => access },
    "@/lib/accounting-access": policy,
    "@/lib/accounting-navigation": navigation,
    "@/lib/accounting-date": dates,
  });
  const render = () => renderToStaticMarkup(React.createElement(AppShell, null, "Page content"));
  let html = render();
  assert.match(html, /href="\/settings\/logs"/);
  assert.equal(policy.canOpenAccountingPath(fullAccess, "/settings/logs"), true);
  assert.match(html, /aria-expanded="true" aria-controls="nav--master"/);
  assert.match(html, /href="\/master\?tab=suppliers" aria-current="page"/);
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
  pathname = "/master/customers/customer-1/edit";
  html = render();
  assert.match(html, /href="\/master\?tab=customers" aria-current="page"/);
  pathname = "/ar/receipts";
  html = render();
  assert.match(html, /href="\/ar\/receipts" aria-current="page"/);
  pathname = "/ar/delivery-orders/so-1/edit";
  html = render();
  assert.match(html, /href="\/ar\/invoices\?tab=so" aria-current="page"/);
  pathname = "/ar/billing-notes/bi-1/edit";
  html = render();
  assert.match(html, /href="\/ar\/invoices\?tab=billingNotes" aria-current="page"/);
  pathname = "/ar/credit-notes/cn-1/edit";
  html = render();
  assert.match(html, /href="\/ar\/credit-notes" aria-current="page"/);
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
  pathname = "/ap/vouchers/po-1/edit";
  html = render();
  assert.match(html, /href="\/ap\/vouchers\?tab=po" aria-current="page"/);
  pathname = "/ap/vouchers/ps/ps-1/edit";
  html = render();
  assert.match(html, /href="\/ap\/vouchers\?tab=ps" aria-current="page"/);
  pathname = "/inventory/issues/is-1/edit";
  html = render();
  assert.match(html, /href="\/inventory\?tab=issues" aria-current="page"/);
  pathname = "/inventory/returns/sr-1/edit";
  html = render();
  assert.match(html, /href="\/inventory\?tab=returns" aria-current="page"/);
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
  access = { ...fullAccess, isAdmin: false, permissions: ["ar.view"] };
  html = render();
  assert.equal(html.includes('href="/master?tab=suppliers"'), false);
  assert.equal(html.includes('href="/settings/access"'), false);
  assert.equal(html.includes('href="/settings/logs"'), false);
  assert.equal(policy.canOpenAccountingPath(access, "/settings/logs"), false);
  pathname = "/login";
  assert.equal(render(), "Page content");
});

test("Sidebar menu search appears before the accounting section and filters menu links", () => {
  const states = [];
  let cursor = 0;
  const { AppShell } = load(["components", "app-shell.tsx"], {
    react: {
      ...React,
      useEffect: () => {},
      useRef: () => ({ current: null }),
      useState(initial) {
        const index = cursor++;
        if (!(index in states)) states[index] = initial;
        return [states[index], value => { states[index] = typeof value === "function" ? value(states[index]) : value; }];
      },
    },
    "next/navigation": { usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams(), useRouter: () => ({}) },
    "next/link": { default: ({ children, ...props }) => React.createElement("a", props, children) },
    "next/image": { default: props => React.createElement("img", props) },
    "@/components/auth-guard": { AuthGuard: ({ children }) => children },
    "@/lib/auth": { getStoredUser: () => ({ username: "Test" }) },
    "@/components/accounting-access-provider": { useAccountingAccess: () => fullAccess },
    "@/lib/accounting-access": policy,
    "@/lib/accounting-navigation": navigation,
    "@/lib/accounting-date": dates,
  });
  function render() { cursor = 0; return AppShell({ children: "Page content" }); }
  function find(tree, predicate) {
    if (!React.isValidElement(tree)) return undefined;
    if (predicate(tree)) return tree;
    for (const child of React.Children.toArray(tree.props.children)) {
      const match = find(child, predicate);
      if (match) return match;
    }
  }
  let tree = render();
  let html = renderToStaticMarkup(tree);
  assert.ok(html.indexOf('aria-label="ค้นหาเมนู"') < html.indexOf(">งานบัญชี</p>"));
  const search = find(tree, element => element.type === "input" && element.props["aria-label"] === "ค้นหาเมนู");
  search.props.onChange({ target: { value: "รับเข้าสินค้า" } });
  tree = render();
  html = renderToStaticMarkup(tree);
  assert.match(html, /href="\/ap\/vouchers\?tab=gr"/);
  assert.doesNotMatch(html, /href="\/ap\/vouchers\?tab=po"/);
  assert.match(html, /aria-expanded="true" aria-controls="nav--ap-vouchers"/);
});

test("Desktop sidebar toggles an icon rail, reopens parent groups, and restores the mobile drawer", () => {
  const states = [];
  let cursor = 0;
  const { AppShell } = load(["components", "app-shell.tsx"], {
    react: {
      ...React,
      useEffect: () => {},
      useRef: () => ({ current: null }),
      useState(initial) {
        const index = cursor++;
        if (!(index in states)) states[index] = initial;
        return [states[index], value => { states[index] = typeof value === "function" ? value(states[index]) : value; }];
      },
    },
    "next/navigation": { usePathname: () => "/master", useSearchParams: () => new URLSearchParams(), useRouter: () => ({}) },
    "next/link": { default: ({ children, ...props }) => React.createElement("a", props, children) },
    "next/image": { default: props => React.createElement("img", props) },
    "@/components/auth-guard": { AuthGuard: ({ children }) => children },
    "@/lib/auth": { getStoredUser: () => ({ username: "Test" }) },
    "@/components/accounting-access-provider": { useAccountingAccess: () => fullAccess },
    "@/lib/accounting-access": policy,
    "@/lib/accounting-navigation": navigation,
    "@/lib/accounting-date": dates,
  });
  function render() { cursor = 0; return AppShell({ children: "Page content" }); }
  function find(tree, label) {
    if (!React.isValidElement(tree)) return undefined;
    if (tree.type === "button" && tree.props["aria-label"] === label) return tree;
    for (const child of React.Children.toArray(tree.props.children)) {
      const match = find(child, label);
      if (match) return match;
    }
  }
  let tree = render();
  find(tree, "ย่อเมนูด้านซ้าย").props.onClick();
  tree = render();
  let html = renderToStaticMarkup(tree);
  assert.match(html, /lg:grid-cols-\[72px_minmax\(0,1fr\)\]/);
  assert.match(html, /title="ข้อมูลหลัก &amp; ผังบัญชี" aria-expanded="false"/);
  assert.match(html, /aria-label="ภาพรวมบัญชี" title="ภาพรวมบัญชี"/);
  assert.equal(find(tree, "ขยายเมนูด้านซ้าย").props["aria-expanded"], false);
  find(tree, "ข้อมูลหลัก & ผังบัญชี").props.onClick();
  tree = render();
  assert.match(renderToStaticMarkup(tree), /lg:grid-cols-\[252px_minmax\(0,1fr\)\]/);
  assert.equal(find(tree, "ข้อมูลหลัก & ผังบัญชี").props["aria-expanded"], true);
  find(tree, "คลังสินค้า / สต็อก").props.onClick();
  tree = render();
  assert.equal(find(tree, "ข้อมูลหลัก & ผังบัญชี").props["aria-expanded"], false);
  assert.equal(find(tree, "คลังสินค้า / สต็อก").props["aria-expanded"], true);
  assert.equal(find(tree, "ลูกหนี้ / รับชำระเงิน").props["aria-expanded"], false);
  find(tree, "ข้อมูลหลัก & ผังบัญชี").props.onClick();
  tree = render();
  assert.equal(find(tree, "ข้อมูลหลัก & ผังบัญชี").props["aria-expanded"], true);
  assert.equal(find(tree, "คลังสินค้า / สต็อก").props["aria-expanded"], false);
  find(tree, "ย่อเมนูด้านซ้าย").props.onClick();
  tree = render();
  find(tree, "ขยายเมนูด้านซ้าย").props.onClick();
  tree = render();
  assert.equal(find(tree, "ย่อเมนูด้านซ้าย").props["aria-expanded"], true);
  find(tree, "ย่อเมนูด้านซ้าย").props.onClick();
  tree = render();
  find(tree, "เปิดเมนู").props.onClick();
  html = renderToStaticMarkup(render());
  assert.match(html, /lg:grid-cols-\[252px_minmax\(0,1fr\)\]/);
  assert.doesNotMatch(html, /-translate-x-full/);
});

test("Access refresh keeps same-session children mounted, rejects revocation/errors, and ignores stale responses", async () => {
  let pathname = "/dashboard";
  let token = "session-1";
  const states = [];
  const effects = [];
  const pendingEffects = [];
  const requests = [];
  const listeners = new Map();
  let cursor = 0;
  const router = { replace() {} };
  const { AccountingAccessProvider } = load(["components", "accounting-access-provider.tsx"], {
    react: {
      ...React,
      useState(initial) {
        const index = cursor++;
        if (!(index in states)) states[index] = initial;
        return [states[index], value => { states[index] = typeof value === "function" ? value(states[index]) : value; }];
      },
      useRef(initial) {
        const index = cursor++;
        if (!(index in states)) states[index] = { current: initial };
        return states[index];
      },
      useEffect(callback, deps) {
        const index = cursor++;
        const previous = effects[index];
        if (!previous || deps.some((value, i) => value !== previous.deps[i])) {
          pendingEffects.push(() => {
            previous?.cleanup?.();
            effects[index] = { deps, cleanup: callback() };
          });
        }
      },
    },
    "next/navigation": { usePathname: () => pathname, useRouter: () => router },
    "@/lib/accounting-access": {
      ...policy, AccountingAccessApi: { me: () => new Promise((resolve, reject) => requests.push({ resolve, reject })) },
    },
    "@/lib/accounting-navigation": navigation,
    "@/lib/auth": { getSessionToken: () => token, getStoredUser: () => ({}) },
  }, {
    window: {
      addEventListener: (name, callback) => listeners.set(name, callback),
      removeEventListener: name => listeners.delete(name),
    },
    Error,
  });
  const children = React.createElement("div", null, "Protected content");
  function render() {
    cursor = 0;
    const tree = AccountingAccessProvider({ children });
    pendingEffects.splice(0).forEach(effect => effect());
    return tree;
  }
  const settle = async (index, access) => { requests[index].resolve(access); await new Promise(resolve => setImmediate(resolve)); };
  assert.match(renderToStaticMarkup(render()), /กำลังตรวจสอบสิทธิ์ Accounting/);
  await settle(0, fullAccess);
  const first = render();
  assert.equal(first.props.children, children);
  pathname = "/master";
  const navigating = render();
  assert.equal(navigating.type, first.type);
  assert.equal(navigating.props.children, children);
  assert.equal(requests.length, 2);
  listeners.get("focus")();
  await settle(2, { ...fullAccess, allowed: false });
  assert.match(renderToStaticMarkup(render()), /ยังไม่ได้รับสิทธิ์ Accounting/);
  await settle(1, fullAccess);
  assert.match(renderToStaticMarkup(render()), /ยังไม่ได้รับสิทธิ์ Accounting/);
  pathname = "/reports";
  render();
  requests[3].reject(new Error("Access service unavailable"));
  await new Promise(resolve => setImmediate(resolve));
  assert.match(renderToStaticMarkup(render()), /Access service unavailable/);
  pathname = "/login";
  assert.equal(render(), children);
  pathname = "/dashboard";
  token = "session-2";
  assert.match(renderToStaticMarkup(render()), /กำลังตรวจสอบสิทธิ์ Accounting/);
  await settle(4, fullAccess);
  assert.equal(render().props.children, children);
  pathname = "/settings/access";
  states[0] = { sessionToken: token, access: { ...fullAccess, isAdmin: false } };
  assert.match(renderToStaticMarkup(render()), /ไม่มีสิทธิ์เข้าเมนูนี้/);
});

test("Cached access for the same session renders immediately, is revalidated by /me and ignored for other sessions", async () => {
  let token = "session-1", pathname = "/dashboard", clock = 0;
  const states = [], effects = [], pendingEffects = [], requests = [];
  const storage = new Map();
  let cursor = 0;
  const router = { replace() {} };
  const { AccountingAccessProvider } = load(["components", "accounting-access-provider.tsx"], {
    react: {
      ...React,
      useState(initial) {
        const index = cursor++;
        if (!(index in states)) states[index] = initial;
        return [states[index], value => { states[index] = typeof value === "function" ? value(states[index]) : value; }];
      },
      useRef(initial) {
        const index = cursor++;
        if (!(index in states)) states[index] = { current: initial };
        return states[index];
      },
      useEffect(callback, deps) {
        const index = cursor++;
        const previous = effects[index];
        if (!previous || deps.some((value, i) => value !== previous.deps[i])) {
          pendingEffects.push(() => { previous?.cleanup?.(); effects[index] = { deps, cleanup: callback() }; });
        }
      },
    },
    "next/navigation": { usePathname: () => pathname, useRouter: () => router },
    "@/lib/accounting-access": {
      ...policy, AccountingAccessApi: { me: () => new Promise((resolve, reject) => requests.push({ resolve, reject })) },
    },
    "@/lib/accounting-navigation": navigation,
    "@/lib/auth": { getSessionToken: () => token, getStoredUser: () => ({}) },
  }, {
    window: {
      addEventListener() {}, removeEventListener() {},
      localStorage: {
        getItem: key => storage.has(key) ? storage.get(key) : null,
        setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key),
      },
    },
    Error,
    Date: { now: () => clock },
  });
  const children = React.createElement("div", null, "Protected content");
  const render = () => { cursor = 0; const tree = AccountingAccessProvider({ children }); pendingEffects.splice(0).forEach(effect => effect()); return tree; };
  const settle = async (index, access) => { requests[index].resolve(access); await new Promise(resolve => setImmediate(resolve)); };

  assert.match(renderToStaticMarkup(render()), /กำลังตรวจสอบสิทธิ์ Accounting/, "first visit waits for /me");
  await settle(0, fullAccess);
  assert.deepEqual(JSON.parse(storage.get("gd_accounting_access")), { sessionToken: "session-1", access: fullAccess });

  // Simulate a full page reload: fresh component state, same session.
  states.length = 0; effects.length = 0;
  render();
  assert.equal(render().props.children, children, "cached access renders before /me returns");
  assert.equal(requests.length, 2, "/me still revalidates");
  await settle(1, { ...fullAccess, allowed: false });
  assert.match(renderToStaticMarkup(render()), /ยังไม่ได้รับสิทธิ์ Accounting/, "revocation from /me replaces the cache");
  assert.equal(JSON.parse(storage.get("gd_accounting_access")).access.allowed, false);

  pathname = "/reports";
  render();
  assert.equal(requests.length, 2, "navigation within a minute reuses the recent /me check");
  clock += 60_000;
  pathname = "/master";
  render();
  assert.equal(requests.length, 3, "navigation after a minute revalidates /me");
  await settle(2, fullAccess);

  storage.set("gd_accounting_access", JSON.stringify({ sessionToken: "session-1", access: fullAccess }));
  token = "session-2";
  states.length = 0; effects.length = 0;
  render();
  assert.match(renderToStaticMarkup(render()), /กำลังตรวจสอบสิทธิ์ Accounting/, "another session's cache is ignored");
  requests[3].reject(new Error("Access service unavailable"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(storage.has("gd_accounting_access"), false, "failed checks clear the cache");
});

test("Only the root layout owns AppShell, not individual pages", () => {
  const app = path.join(__dirname, "..", "src", "app");
  assert.match(fs.readFileSync(path.join(app, "layout.tsx"), "utf8"), /<AppShell>/);
  function check(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) check(filename);
      else if (entry.name === "page.tsx") assert.doesNotMatch(fs.readFileSync(filename, "utf8"), /AppShell/);
    }
  }
  check(app);
});

test("Responsive styles bound modal height and retain touch-friendly controls and scrollable tables", () => {
  const postcss = require("postcss");
  const css = postcss.parse(fs.readFileSync(path.join(__dirname, "..", "src", "app", "globals.css"), "utf8"));
  const rules = [];
  css.walkRules(rule => {
    const declarations = {};
    rule.walkDecls(declaration => { declarations[declaration.prop] = declaration.value; });
    rules.push({ selector: rule.selector, media: rule.parent.params, declarations });
  });
  const modal = rules.find(rule => rule.selector === ".accounting-modal > div" && !rule.media);
  assert.equal(modal.declarations["max-height"], "calc(100dvh - 2rem)");
  assert.equal(modal.declarations["overflow-y"], "auto");
  const touch = rules.find(rule => rule.selector.includes("body input[class]"));
  assert.equal(touch.media, "(max-width: 1023px)");
  assert.equal(touch.declarations["font-size"], "16px");
  assert.equal(touch.declarations["min-height"], "44px");
  const table = rules.find(rule => rule.selector === ".accounting-shell table");
  assert.equal(table.media, "(max-width: 1023px)");
  assert.equal(table.declarations["min-width"], "640px");
  for (const segments of [
    ["components", "inventory-data.tsx"],
  ]) {
    const source = fs.readFileSync(path.join(__dirname, "..", "src", ...segments), "utf8");
    assert.doesNotMatch(source, /accounting-modal|aria-modal/);
    assert.match(source, /href="\/inventory\/issues\/new"/);
  }
  for (const file of ["simple-master.tsx", "supplier-master.tsx"]) {
    const source = fs.readFileSync(path.join(__dirname, "..", "src", "components", file), "utf8");
    assert.doesNotMatch(source, /accounting-modal|aria-modal/);
  }
  const poPage = fs.readFileSync(path.join(__dirname, "..", "src", "components", "purchase-orders.tsx"), "utf8");
  assert.doesNotMatch(poPage, /accounting-modal|aria-modal/);
  assert.match(poPage, /grid-cols-2 gap-2.*md:grid-cols-6 xl:grid-cols-12/);
  const biPage = fs.readFileSync(path.join(__dirname, "..", "src", "components", "billing-notes.tsx"), "utf8");
  assert.doesNotMatch(biPage, /accounting-modal|aria-modal/);
  assert.match(biPage, /md:grid-cols-2/);
  const rvPage = fs.readFileSync(path.join(__dirname, "..", "src", "components", "receipt-vouchers.tsx"), "utf8");
  assert.doesNotMatch(rvPage, /accounting-modal|aria-modal/);
  assert.match(rvPage, /sm:grid-cols-3/);
});
