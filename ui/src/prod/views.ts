/*
  Each role's views, the cards in its sidebar (doc/comparisons/METIS_DESIGN.md, "Page by page"):
  the first is where the role's page opens. Every role also has an Activity view.
*/
import type { ProdKey } from "./i18n";
import { useViewPart } from "./router";
import type { IsoName } from "./ui/Icon";
import type { Role } from "./vault";

export const VIEWS = {
  admin: ["clinics", "researchers", "studies", "ledger"],
  clinic: ["stations", "new", "today", "give", "all"],
  patient: ["card", "visits", "consents", "requests"],
  researcher: ["new", "answers", "waiting", "files"],
} as const satisfies Record<Role, readonly string[]>;

export type ViewOf<R extends Role> = (typeof VIEWS)[R][number] | "activity";

export const ICONS: { [R in Role]: Record<(typeof VIEWS)[R][number], IsoName> } = {
  admin: { clinics: "house", researchers: "target", studies: "folder", ledger: "chart-column" },
  clinic: {
    new: "file-up",
    stations: "target",
    today: "calendar-days",
    give: "inbox",
    all: "list-checks",
  },
  patient: { card: "hash", visits: "calendar-days", consents: "shield-check", requests: "inbox" },
  researcher: { new: "file-up", answers: "list-checks", waiting: "history", files: "file-text" },
};

/** The icon that stands for each role, on the connect screen. */
export const ROLE_ICONS: Record<Role, IsoName> = {
  admin: "house",
  clinic: "file-up",
  patient: "shield-check",
  researcher: "list-checks",
};

export const viewKey = (role: Role, view: string): ProdKey =>
  (view === "activity" ? "view.activity" : `view.${role}.${view}`) as ProdKey;

/** A view's name for `role`, or its first view when the address names none or another. */
export function viewFor<R extends Role>(role: R, part: string): ViewOf<R> {
  const views = VIEWS[role] as readonly string[];
  if (part === "activity" || views.includes(part)) return part as ViewOf<R>;
  return views[0] as ViewOf<R>;
}

/** The current view of `role`'s page, from the address. */
export const useView = <R extends Role>(role: R): ViewOf<R> => viewFor(role, useViewPart());
