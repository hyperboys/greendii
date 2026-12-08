export type BusyState = { saving: boolean; navigating: boolean };

const NAVIGATION_TIMEOUT_MS = 8_000;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
// Background or session requests that should never block the screen.
const IGNORED_PATHS = [/^\/api\/auth\//, /^\/api\/accounting-notifications\//, /^\/api\/accounting-logs/];
const listeners = new Set<() => void>();
let writes = 0;
let navigationTimer: ReturnType<typeof setTimeout> | null = null;
let state: BusyState = { saving: false, navigating: false };

function update() {
  const next = { saving: writes > 0, navigating: navigationTimer !== null };
  if (next.saving === state.saving && next.navigating === state.navigating) return;
  state = next;
  listeners.forEach(listener => listener());
}

export function getBusyState() {
  return state;
}

export function subscribeBusy(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Shows the global loading popup while `work` (a save, action or upload) is in flight. */
export function trackBusyWork<T>(work: Promise<T>): Promise<T> {
  writes++;
  update();
  // Finish after the caller's own continuation, so a save that navigates can mark the
  // navigation before the popup would otherwise close and flash.
  const done = () => { setTimeout(() => { writes--; update(); }, 0); };
  work.then(done, done);
  return work;
}

/** Keeps the popup open after a save until the next page mounts (or a timeout passes). */
export function markNavigationPending() {
  if (navigationTimer) clearTimeout(navigationTimer);
  navigationTimer = setTimeout(clearNavigationPending, NAVIGATION_TIMEOUT_MS);
  update();
}

export function clearNavigationPending() {
  if (!navigationTimer) return;
  clearTimeout(navigationTimer);
  navigationTimer = null;
  update();
}

export function trackSidebarNavigation(event: MouseEvent, currentHref: string) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>("#accounting-sidebar a[href]");
  if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
  const current = new URL(currentHref);
  const destination = new URL(link.href, current);
  if (destination.origin !== current.origin ||
      (destination.pathname === current.pathname && destination.search === current.search)) return;
  markNavigationPending();
}

export function isBusyWrite(input: RequestInfo | URL, init?: RequestInit) {
  const method = (init?.method || (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET")).toUpperCase();
  if (!WRITE_METHODS.has(method)) return false;
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const path = url.startsWith("/") ? url : new URL(url, "http://local").pathname;
  return path.startsWith("/api/") && !IGNORED_PATHS.some(pattern => pattern.test(path));
}

/** Wraps a fetch implementation so user-triggered API writes drive the loading popup. */
export function withBusyTracking(fetcher: typeof fetch): typeof fetch {
  return (input, init) => {
    const request = fetcher(input, init);
    return isBusyWrite(input, init) ? trackBusyWork(request) : request;
  };
}

type Navigate = (...args: never[]) => unknown;

/** Makes router navigations started right after a save keep the popup open. */
export function withNavigationTracking<T extends Navigate>(navigate: T): T {
  return ((...args: Parameters<T>) => {
    if (state.saving) markNavigationPending();
    return navigate(...args);
  }) as T;
}
