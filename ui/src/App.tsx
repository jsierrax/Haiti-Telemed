import LangToggle from "./components/LangToggle";
import ThemeToggle from "./components/ThemeToggle";
import { useT } from "./lib/i18n";
import { hrefOf, type Route, useRoute } from "./lib/router";
import AdminPage from "./pages/AdminPage";
import ClinicPage from "./pages/ClinicPage";
import DemoPage from "./pages/DemoPage";
import HomePage from "./pages/HomePage";
import NotFoundPage from "./pages/NotFoundPage";
import PatientPage from "./pages/PatientPage";
import PublicPage from "./pages/PublicPage";
import ResearcherPage from "./pages/ResearcherPage";

/** The menu: the guided demo, then one page per party. */
export const MENU = ["demo", "admin", "clinic", "patient", "researcher", "public"] as const;

const PAGES: Record<Route, () => React.JSX.Element> = {
  home: HomePage,
  demo: DemoPage,
  admin: AdminPage,
  clinic: ClinicPage,
  patient: PatientPage,
  researcher: ResearcherPage,
  public: PublicPage,
  notfound: NotFoundPage,
};

export default function App() {
  const { t } = useT();
  const route = useRoute();
  const Page = PAGES[route];

  return (
    <div className="page page--wide">
      <header className="page__top">
        <a href={hrefOf("home")} className="wordmark page__home">
          Telesphoros <span className="wordmark__second">{t("brand.second")}</span>
        </a>
        <nav className="page__nav" aria-label={t("nav.label")}>
          <ul>
            {MENU.map((item) => (
              <li key={item}>
                <a
                  href={hrefOf(item)}
                  className="bracketed"
                  aria-current={route === item ? "page" : undefined}
                >
                  {t(`nav.${item}`)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <span className="page__switches">
          <LangToggle />
          <ThemeToggle />
        </span>
      </header>

      <main className="page__main">
        <Page />
      </main>

      <footer className="page__footer">
        <span className="muted">{t("footer")}</span>
      </footer>
    </div>
  );
}
