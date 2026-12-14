/** An action's disclosures (disclosure.ts) as the inspector's rows, in the reader's language. */
import type { DisclosureItem } from "./disclosure";
import type { ProdKey } from "./i18n";
import type { InspectorItem } from "./ui/Inspector";

type T = (key: ProdKey, values?: Record<string, string | number>) => string;

export const inspectorItems = (items: readonly DisclosureItem[], t: T): InspectorItem[] =>
  items.map((i) => ({ label: t(i.label), value: i.words ? t(i.value as ProdKey) : i.value }));
