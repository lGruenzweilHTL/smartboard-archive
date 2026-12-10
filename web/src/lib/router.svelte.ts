// Tiny client router on the History API.
export type Route =
  | { name: "home" }
  | { name: "class"; cls: string }
  | { name: "lesson"; cls: string; lesson: string }
  | { name: "notfound" };

export const location_ = $state({ path: window.location.pathname, search: window.location.search });

function sync() {
  location_.path = window.location.pathname;
  location_.search = window.location.search;
}

export function parseRoute(path: string): Route {
  if (path === "/" || path === "") return { name: "home" };
  let m = /^\/c\/([^/]+)\/?$/.exec(path);
  if (m) return { name: "class", cls: decodeURIComponent(m[1]!) };
  m = /^\/c\/([^/]+)\/([^/]+)\/?$/.exec(path);
  if (m) return { name: "lesson", cls: decodeURIComponent(m[1]!), lesson: decodeURIComponent(m[2]!) };
  return { name: "notfound" };
}

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (opts.replace) window.history.replaceState(null, "", to);
  else window.history.pushState(null, "", to);
  sync();
  window.scrollTo(0, 0);
}

/** Replace the query string without adding a history entry. `null` removes a key. */
export function setQuery(values: Record<string, string | null>) {
  const q = new URLSearchParams(window.location.search);
  for (const [k, v] of Object.entries(values)) {
    if (v === null || v === "") q.delete(k);
    else q.set(k, v);
  }
  const s = q.toString();
  window.history.replaceState(null, "", window.location.pathname + (s ? `?${s}` : ""));
  sync();
}

export function startRouter() {
  window.addEventListener("popstate", sync);
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.("a");
    if (!a || a.target || a.hasAttribute("download")) return;
    const url = new URL(a.href, window.location.href);
    if (url.origin !== window.location.origin || url.pathname.startsWith("/data/")) return;
    e.preventDefault();
    navigate(url.pathname + url.search);
  });
}
