import type { Key } from "../lib/i18n";
import { useT } from "../lib/i18n";

/** A party's page before it is built: its title and what it will do. */
export default function Building({ title, text }: { title: Key; text: Key }) {
  const { t } = useT();
  return (
    <>
      <h1 className="title">{t(title)}</h1>
      <p className="lede">{t(text)}</p>
      <p className="muted">{t("page.building")}</p>
    </>
  );
}
