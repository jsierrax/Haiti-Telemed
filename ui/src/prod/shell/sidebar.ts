/*
  Whether the sidebar shows (doc/comparisons/METIS_DESIGN.md, "The shell"). On a computer it shows
  until the person hides it, and the choice is kept; on a phone it is a drawer, closed until opened.
  The title bar's button only appears while a page has a sidebar.
*/
import { useSyncExternalStore } from "react";

const KEY = "sidebar";
const listeners = new Set<() => void>();
let hidden = (() => {
  try {
    return localStorage.getItem(KEY) === "hidden";
  } catch {
    return false;
  }
})();
let drawerOpen = false;
let mounted = 0;

const emit = () => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** A narrow screen, where the sidebar is a drawer. */
export const narrow = () => globalThis.matchMedia?.("(max-width: 47.99rem)").matches ?? false;

export function toggleSidebar(): void {
  if (narrow()) drawerOpen = !drawerOpen;
  else {
    hidden = !hidden;
    try {
      localStorage.setItem(KEY, hidden ? "hidden" : "shown");
    } catch {
      // storage is blocked: the choice lasts until the page is reloaded
    }
  }
  emit();
}

export function closeDrawer(): void {
  if (!drawerOpen) return;
  drawerOpen = false;
  emit();
}

/** Called by the sidebar while it is on the page. */
export function sidebarMounted(): () => void {
  mounted++;
  emit();
  return () => {
    mounted--;
    drawerOpen = false;
    emit();
  };
}

type State = { present: boolean; hidden: boolean; drawerOpen: boolean };
let snapshot: State = { present: false, hidden, drawerOpen };
const current = (): State => {
  const present = mounted > 0;
  if (
    snapshot.present !== present ||
    snapshot.hidden !== hidden ||
    snapshot.drawerOpen !== drawerOpen
  ) {
    snapshot = { present, hidden, drawerOpen };
  }
  return snapshot;
};

export const useSidebar = (): State => useSyncExternalStore(subscribe, current);
