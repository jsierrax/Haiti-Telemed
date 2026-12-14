/*
  The production page's addresses: the part after # chooses the party's page, then its view
  (#/researcher/answers, doc/comparisons/METIS_DESIGN.md), so the back and forward buttons and
  direct links work, as in the demo.
*/
import { useSyncExternalStore } from "react";

export const ROUTES = ["home", "admin", "clinic", "patient", "researcher"] as const;
export type Route = (typeof ROUTES)[number] | "notfound";

const parts = (hash: string) => hash.replace(/^#\/?/, "").split("?")[0]?.split("/") ?? [];

export function routeOf(hash: string): Route {
  const name = parts(hash)[0] ?? "";
  if (name === "") return "home";
  return (ROUTES as readonly string[]).includes(name) ? (name as Route) : "notfound";
}

/** The view part of the address, "" when there is none. */
export const viewOf = (hash: string): string => parts(hash)[1] ?? "";

export const hrefOf = (route: (typeof ROUTES)[number], view?: string) =>
  route === "home" ? "#/" : view ? `#/${route}/${view}` : `#/${route}`;

const subscribe = (f: () => void) => {
  window.addEventListener("hashchange", f);
  return () => window.removeEventListener("hashchange", f);
};

export const useRoute = (): Route =>
  useSyncExternalStore(subscribe, () => routeOf(window.location.hash));

export const useViewPart = (): string =>
  useSyncExternalStore(subscribe, () => viewOf(window.location.hash));
