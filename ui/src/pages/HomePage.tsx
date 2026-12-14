import { type Key, useT } from "../lib/i18n";
import { hrefOf } from "../lib/router";

const ROLES: {
  route: "demo" | "admin" | "clinic" | "patient" | "researcher" | "public";
  text: Key;
}[] = [
  { route: "demo", text: "home.demo" },
  { route: "admin", text: "home.admin" },
  { route: "clinic", text: "home.clinic" },
  { route: "patient", text: "home.patient" },
  { route: "researcher", text: "home.researcher" },
  { route: "public", text: "home.public" },
];

/** The role chooser: who are you in the demo? */
export default function HomePage() {
  const { t } = useT();
  return (
    <>
      <h1 className="title">{t("title")}</h1>
      <p className="lede">{t("home.lede")}</p>
      <p className="notice" role="note">
        <strong>{t("notice.strong")}</strong> {t("notice.text")}
      </p>
      <ul className="roles" aria-label={t("home.chooser")}>
        {ROLES.map((role) => (
          <li key={role.route} className="role">
            <a href={hrefOf(role.route)} className="bracketed">
              {t(`nav.${role.route}`)}
            </a>
            <p className="role__text">{t(role.text)}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
