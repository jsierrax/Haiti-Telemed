import { BackupConfigProvider } from "./backup/config";
import RoleGate from "./components/RoleGate";
import { type ProdKey, useProdT } from "./i18n";
import AdminPage from "./pages/AdminPage";
import ClinicPage from "./pages/ClinicPage";
import HomePage from "./pages/HomePage";
import PatientPage from "./pages/PatientPage";
import ResearcherPage from "./pages/ResearcherPage";
import { hrefOf, type Route, useRoute, useViewPart } from "./router";
import type { Settings, SettingsResult } from "./settings";
import QuickFind from "./shell/QuickFind";
import StatusBar from "./shell/StatusBar";
import { useSidebar } from "./shell/sidebar";
import TitleBar from "./shell/TitleBar";
import { useConnectedRole } from "./store";
import { viewFor, viewKey } from "./views";

/** The page's name in the title bar's breadcrumb. */
const SUBTITLE: Record<Route, ProdKey> = {
  home: "shell.connect",
  admin: "parties.admin",
  clinic: "parties.clinic",
  patient: "parties.patient",
  researcher: "parties.researcher",
  notfound: "notfound.title",
};

function NotFound() {
  const { t } = useProdT();
  return (
    <section className="section">
      <h1 className="title">{t("notfound.title")}</h1>
      <a href={hrefOf("home")} className="bracketed">
        {t("notfound.home")}
      </a>
    </section>
  );
}

function AdminDisabled() {
  const { t } = useProdT();
  return (
    <section className="section" data-testid="admin-disabled">
      <h1 className="title">{t("admin.disabled.title")}</h1>
      <p className="hint">{t("admin.disabled.hint")}</p>
      <a href={hrefOf("home")} className="bracketed">
        {t("notfound.home")}
      </a>
    </section>
  );
}

const PAGES = {
  admin: AdminPage,
  clinic: ClinicPage,
  patient: PatientPage,
  researcher: ResearcherPage,
} as const;

function Page({ route, settings }: { route: Route; settings: Settings }) {
  const { t } = useProdT();
  const connected = useConnectedRole();
  if (route === "home") return <HomePage settings={settings} />;
  if (route === "notfound") return <NotFound />;
  if (route === "admin" && !settings.adminEnabled) return <AdminDisabled />;
  // Connected as one role, any other role's page is the connect screen: a party reaches only its
  // own page (doc/PREPROD_WEB_APP_DESIGN.md, "Role access").
  if (connected && connected !== route) {
    return <HomePage settings={settings} elsewhere={route} />;
  }
  const RolePage = PAGES[route];
  // Each party's page is behind its own vault, which connects the tab as that role.
  return (
    <RoleGate role={route} title={t(`parties.${route}`)} settings={settings}>
      <RolePage settings={settings} />
    </RoleGate>
  );
}

/** The settings are wrong: say which, and go no further. */
function SettingsErrors({ result }: { result: Extract<SettingsResult, { ok: false }> }) {
  const { t } = useProdT();
  return (
    <section className="section" aria-labelledby="settings-heading">
      <h1 id="settings-heading" className="title">
        {t("settings.title")}
      </h1>
      <p className="lede">{t("settings.intro")}</p>
      <ul role="alert">
        {result.errors.map((e) => (
          <li key={e.name}>
            <code>{e.name}</code>: {t(`settings.problem.${e.problem}`)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The production web app, in Metis's design (doc/comparisons/METIS_DESIGN.md): a title bar that
 * says where you are, the page, and a status bar with the network, the wallet, the vault and the
 * switches. A role's page adds its sidebar of views.
 */
export default function ProdApp({ settings }: { settings: SettingsResult }) {
  const { t } = useProdT();
  const route = useRoute();
  const part = useViewPart();
  const sidebar = useSidebar();
  const role = route === "home" || route === "notfound" ? null : route;
  const backup = { googleClientId: settings.ok ? settings.settings.googleClientId : null };
  return (
    <BackupConfigProvider value={backup}>
      <div className="app">
        <TitleBar
          subtitle={t(SUBTITLE[route])}
          view={role && sidebar.present ? t(viewKey(role, viewFor(role, part))) : undefined}
        >
          <QuickFind />
        </TitleBar>
        <main className="app__main" data-sidebar={sidebar.present || undefined}>
          {settings.ok ? (
            <Page route={route} settings={settings.settings} />
          ) : (
            <SettingsErrors result={settings} />
          )}
        </main>
        <StatusBar networkId={settings.ok ? settings.settings.networkId : null} />
      </div>
    </BackupConfigProvider>
  );
}
