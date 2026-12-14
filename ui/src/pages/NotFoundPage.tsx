import { useT } from "../lib/i18n";
import { hrefOf } from "../lib/router";

export default function NotFoundPage() {
  const { t } = useT();
  return (
    <>
      <h1 className="title">{t("notfound.title")}</h1>
      <p className="lede">{t("notfound.text")}</p>
      <a href={hrefOf("home")} className="bracketed">
        {t("notfound.home")}
      </a>
    </>
  );
}
