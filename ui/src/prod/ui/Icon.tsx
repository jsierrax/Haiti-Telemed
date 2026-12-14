import { type CSSProperties, useSyncExternalStore } from "react";
import { cssUrl } from "../../lib/cssUrl";
import { currentSet, subscribeSet } from "../themeSet";

/*
  Icons drawn as CSS masks, so they take the colour of the text around them: Lucide's line glyphs
  for controls, and Metis's isometric icons for views and roles, solid in the Mono set and line in
  Electric. All decorative: the text beside an icon says what it is.

  Where they come from:
  - icons/lucide/: Lucide (https://lucide.dev), lucide-static 1.75.0, ISC licence in
    icons/lucide/LICENSE. Copied from Metis's assets/icons.
  - icons/iso-solid/, icons/iso-line/: Metis's isometric icons, made by its tools/iso_icons.py
    (Apache-2.0, https://github.com/honoratkablansi/metis).
*/

const urls = (files: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(files).map(([path, url]) => [path.replace(/^.*\/(.+)\.svg$/, "$1"), url]),
  );

const LUCIDE = urls(
  import.meta.glob<string>("../icons/lucide/*.svg", {
    eager: true,
    query: "?url",
    import: "default",
  }),
);
const ISO_SOLID = urls(
  import.meta.glob<string>("../icons/iso-solid/*.svg", {
    eager: true,
    query: "?url",
    import: "default",
  }),
);
const ISO_LINE = urls(
  import.meta.glob<string>("../icons/iso-line/*.svg", {
    eager: true,
    query: "?url",
    import: "default",
  }),
);

export type LucideName =
  | "menu"
  | "panel-left"
  | "search"
  | "chevron-down"
  | "chevron-left"
  | "chevron-right"
  | "check"
  | "x"
  | "copy"
  | "ellipsis-vertical"
  | "plus"
  | "activity"
  | "clock"
  | "calendar"
  | "key-round"
  | "triangle-alert"
  | "loader-circle"
  | "eye"
  | "eye-off"
  | "log-out"
  | "download"
  | "upload"
  | "file-text"
  | "refresh-cw"
  | "users"
  | "user-plus"
  | "shield-check"
  | "hash"
  | "keyboard"
  | "external-link"
  | "info"
  | "circle-check"
  | "send-horizontal";

export type IsoName =
  | "house"
  | "target"
  | "folder"
  | "chart-column"
  | "file-up"
  | "calendar-days"
  | "inbox"
  | "list-checks"
  | "shield-check"
  | "history"
  | "file-text"
  | "stamp"
  | "hash"
  | "clock"
  | "search"
  | "star";

const style = (url: string | undefined): CSSProperties => {
  const mask = url ? cssUrl(url) : "none";
  return { maskImage: mask, WebkitMaskImage: mask };
};

/** A Lucide glyph, 1em by default. */
export function Icon({ name, className = "" }: { name: LucideName; className?: string }) {
  return (
    <span
      className={`icon ${className}`.trim()}
      style={style(LUCIDE[name])}
      data-icon={name}
      aria-hidden="true"
    />
  );
}

/** One of Metis's isometric icons, in the active set's style. */
export function IsoIcon({ name, className = "" }: { name: IsoName; className?: string }) {
  const set = useSyncExternalStore(subscribeSet, currentSet);
  return (
    <span
      className={`iso ${className}`.trim()}
      style={style((set === "electric" ? ISO_LINE : ISO_SOLID)[name])}
      data-icon={name}
      aria-hidden="true"
    />
  );
}
