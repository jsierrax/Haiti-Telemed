import type { VisitBundle } from "@telesphoros/backend/storage/bundle";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { timeOf } from "../activity";
import { useHistory } from "../history";
import { useProdT } from "../i18n";
import { hrefOf, useRoute } from "../router";
import { useConnectedRole, useVaultEntry } from "../store";
import { studyNameOf } from "../studies";
import { Icon } from "../ui/Icon";
import { fromHex, type Role } from "../vault";
import { VIEWS, viewKey } from "../views";

export type Found = {
  readonly key: string;
  readonly label: string;
  readonly detail: string;
  readonly href: string;
  /** Text searched besides the label and the detail, such as a full ID. */
  readonly extra?: string;
};

type Named = { readonly id: string; readonly name: string; readonly at: string };
type Request = { readonly study: string; readonly requestSecret: string; readonly at: string };

/** Entries whose label, detail or extra text contains every word typed, in any case. */
export function search(entries: readonly Found[], query: string): Found[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...entries];
  return entries.filter((e) => {
    const text = `${e.label} ${e.detail} ${e.extra ?? ""}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** What the role can find: its views, its actions, and what its vault keeps. */
function useEntries(role: Role): Found[] {
  const { t } = useProdT();
  const history = useHistory(role);
  const [visits] = useVaultEntry<VisitBundle[]>(`${role}/visits`);
  const [requests] = useVaultEntry<Request[]>("researcher/requests");
  const [clinics] = useVaultEntry<Named[]>("admin/clinics");
  const [researchers] = useVaultEntry<Named[]>("admin/researchers");
  const view = t("shell.find.view");
  const entries: Found[] = (VIEWS[role] as readonly string[]).concat("activity").map((v) => ({
    key: `view-${v}`,
    label: t(viewKey(role, v)),
    detail: view,
    href: hrefOf(role, v),
  }));
  if (role === "clinic") {
    for (const v of visits ?? []) {
      entries.push({
        key: `visit-${v.salt}`,
        label: `${v.visit.patient.syntheticId} · ${v.visit.patient.age} ${v.visit.patient.sex}`,
        detail: `${t("view.clinic.all")} · ${v.visit.visitDate}`,
        href: hrefOf("clinic", "all"),
      });
    }
  }
  if (role === "patient") {
    for (const v of visits ?? []) {
      entries.push({
        key: `visit-${v.salt}`,
        label: `${v.visit.visitDate} · ${v.visit.clinic}`,
        detail: t("view.patient.visits"),
        href: hrefOf("patient", "visits"),
      });
    }
  }
  if (role === "researcher") {
    for (const r of requests ?? []) {
      entries.push({
        key: `request-${r.requestSecret}`,
        label: studyNameOf(fromHex(r.study)),
        detail: `${t("view.researcher.answers")} · ${timeOf(r.at)}`,
        href: hrefOf("researcher", "answers"),
        extra: `tsr1.${r.study}.${r.requestSecret}`,
      });
    }
  }
  if (role === "admin") {
    for (const [list, v] of [
      [clinics, "clinics"],
      [researchers, "researchers"],
    ] as const) {
      for (const m of list ?? []) {
        entries.push({
          key: `${v}-${m.id}`,
          label: m.name,
          detail: `${t(viewKey("admin", v))} · ${m.id.slice(0, 8)}…`,
          href: hrefOf("admin", v),
          extra: m.id,
        });
      }
    }
  }
  for (const e of history) {
    entries.push({
      key: `history-${e.id}`,
      label: e.subject
        ? `${t(`activity.circuit.${e.circuit}`)} · ${e.subject}`
        : t(`activity.circuit.${e.circuit}`),
      detail: `${t("view.activity")} · ${timeOf(e.at)}`,
      href: hrefOf(role, "activity"),
      extra: e.txId ?? "",
    });
  }
  return entries;
}

/** The search box and its results, while open. */
function FindDialog({ role, onClose }: { role: Role; onClose: () => void }) {
  const { t } = useProdT();
  const entries = useEntries(role);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const found = search(entries, query).slice(0, 12);
  useEffect(() => input.current?.focus(), []);

  const go = (f: Found | undefined) => {
    if (!f) return;
    window.location.hash = f.href;
    onClose();
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      // Only Quick Find closes, not a detail panel under it.
      e.stopPropagation();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, found.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(found[active]);
    }
  };

  return (
    <div className="find-layer">
      <button
        type="button"
        className="find-layer__scrim"
        aria-label={t("shell.find.close")}
        onClick={onClose}
      />
      <div
        className="find-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("shell.find.title")}
      >
        <div className="find-dialog__box">
          <Icon name="search" />
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-results`}
            aria-activedescendant={found[active] ? `${id}-${active}` : undefined}
            aria-label={t("shell.find.title")}
            placeholder={t("shell.find.placeholder")}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKey}
          />
          <span className="kbd">Esc</span>
        </div>
        <div
          id={`${id}-results`}
          role="listbox"
          className="find-dialog__results"
          aria-label={t("shell.find.results")}
        >
          {found.length === 0 && <p className="find-dialog__none">{t("shell.find.none")}</p>}
          {found.map((f, i) => (
            // The keyboard moves through the options from the search box (aria-activedescendant).
            // biome-ignore lint/a11y/useKeyWithClickEvents: as above.
            <div
              key={f.key}
              id={`${id}-${i}`}
              role="option"
              tabIndex={-1}
              aria-selected={i === active}
              className="find-dialog__option"
              onMouseEnter={() => setActive(i)}
              onClick={() => go(f)}
            >
              <span className="find-dialog__label">{f.label}</span>
              <span className="find-dialog__detail">{f.detail}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Quick Find, after Metis's (Ctrl+K, ⌘K on a Mac): searches the connected role's own entries (its
 * views, its actions, and what its vault keeps: visits, requests, clinics and researchers) and
 * opens the view that holds the one chosen. Only on the role's own page.
 */
export default function QuickFind() {
  const { t } = useProdT();
  const role = useConnectedRole();
  const route = useRoute();
  const [open, setOpen] = useState(false);
  const here = role !== null && route === role;
  useEffect(() => {
    if (!here) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [here]);
  if (!here || !role) return null;
  return (
    <>
      <button
        type="button"
        className="find-button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        data-testid="quick-find"
      >
        <Icon name="search" />
        <span className="find-button__text">{t("shell.find.button")}</span>
        <span className="kbd">Ctrl K</span>
      </button>
      {open && <FindDialog role={role} onClose={() => setOpen(false)} />}
    </>
  );
}
