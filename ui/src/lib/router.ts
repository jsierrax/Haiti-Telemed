/*
  A small hash router: one page per party, at #/admin, #/clinic, #/patient, #/researcher and
  #/public, plus the guided demo at #/demo. Hash routes need no server configuration, and the back
  and forward buttons work as usual.
*/
import { useSyncExternalStore } from "react";

export const ROUTES = [
  "home",
  "demo",
  "admin",
  "clinic",
  "patient",
  "researcher",
  "public",
] as const;
export type Route = (typeof ROUTES)[number] | "notfound";

/** The route for a location hash such as "#/clinic". An empty hash is the home page. */
export function routeOf(hash: string): Route {
  const path = hash.replace(/^#\/?/, "").replace(/\/+$/, "");
  if (path === "") return "home";
  return (ROUTES as readonly string[]).includes(path) && path !== "home"
    ? (path as Route)
    : "notfound";
}

export const hrefOf = (route: Exclude<Route, "notfound">) =>
  route === "home" ? "#/" : `#/${route}`;

function subscribe(listener: () => void): () => void {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

/** The current route; re-renders when it changes. */
export function useRoute(): Route {
  return useSyncExternalStore(subscribe, () => routeOf(window.location.hash));
}
