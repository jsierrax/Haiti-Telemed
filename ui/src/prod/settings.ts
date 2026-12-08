/*
  The production page's build settings (doc/PREPROD_UI.md, "Build settings"). They are fixed when
  the page is built, from VITE_* environment variables, and checked when it loads: a wrong setting
  stops the page with a message naming it, rather than sending anything to the wrong place.
*/

export const PROVERS = ["device", "wallet", "service"] as const;
export const PAYERS = ["hrdf", "researcher", "own"] as const;
/** The networks the page can be built for: Preprod, Preview, and the local devnet for testing. */
export const NETWORKS = ["preprod", "preview", "undeployed"] as const;

export type Prover = (typeof PROVERS)[number];
export type Payer = (typeof PAYERS)[number];
export type NetworkId = (typeof NETWORKS)[number];

export type Settings = {
  /** The contract on the network, 64 hexadecimal characters. */
  readonly contractAddress: string;
  readonly networkId: NetworkId;
  /** Who may prove, in the build's order. "device" is the default when offered. */
  readonly provers: readonly Prover[];
  /** Who may pay a patient's fees, in the build's order. "hrdf" is suggested when offered. */
  readonly payers: readonly Payer[];
  /** HRDF's fee and proving service, or null when neither "hrdf" nor "service" is offered. */
  readonly hrdfService: string | null;
  /** Where the circuits' files are, when not beside the page (chain/zk-base.ts), or null. */
  readonly zkUrl: string | null;
  /**
   * The page's OAuth client ID with Google, so a patient can keep their backup in their own Google
   * Drive (backup/googleDrive.ts), or null: then only the backup file is offered.
   */
  readonly googleClientId: string | null;
  /**
   * Whether the HRDF administrator route (#/admin) is enabled in this build. Defaults to true; set
   * VITE_ADMIN_ENABLED=false on public patient/clinic deployments to hide and disable #/admin.
   */
  readonly adminEnabled: boolean;
};

export type SettingName =
  | "VITE_CONTRACT_ADDRESS"
  | "VITE_NETWORK_ID"
  | "VITE_PROVERS"
  | "VITE_PAYERS"
  | "VITE_HRDF_SERVICE"
  | "VITE_ZK_URL"
  | "VITE_GOOGLE_CLIENT_ID"
  | "VITE_ADMIN_ENABLED";

export type SettingProblem =
  | "missing"
  | "contract"
  | "network"
  | "unknown option"
  | "repeated option"
  | "empty list"
  | "url"
  | "insecure url"
  | "google client"
  | "boolean";

export type SettingError = { readonly name: SettingName; readonly problem: SettingProblem };

export type SettingsResult =
  | { readonly ok: true; readonly settings: Settings }
  | { readonly ok: false; readonly errors: readonly SettingError[] };

type Env = Partial<Record<SettingName, string | undefined>>;

/** A comma-separated list of options, each from `allowed`, at least one, none repeated. */
function list<T extends string>(
  raw: string,
  allowed: readonly T[],
): { ok: true; value: T[] } | { ok: false; problem: SettingProblem } {
  const items = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
  if (items.length === 0) return { ok: false, problem: "empty list" };
  if (items.some((s) => !(allowed as readonly string[]).includes(s))) {
    return { ok: false, problem: "unknown option" };
  }
  if (new Set(items).size !== items.length) return { ok: false, problem: "repeated option" };
  return { ok: true, value: items as T[] };
}

/** HTTPS, or HTTP on this computer only (for a local devnet). */
function serviceUrl(
  raw: string,
): { ok: true; value: string } | { ok: false; problem: SettingProblem } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, problem: "url" };
  }
  if (url.protocol === "https:") return { ok: true, value: url.href.replace(/\/$/, "") };
  if (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    return { ok: true, value: url.href.replace(/\/$/, "") };
  }
  return { ok: false, problem: url.protocol === "http:" ? "insecure url" : "url" };
}

/**
 * Checks the build settings. The proving and paying lists default to the page's defaults (proving
 * on the device, HRDF paying); the contract address and network have no default.
 */
export function readSettings(env: Env): SettingsResult {
  const errors: SettingError[] = [];
  const get = (name: SettingName) => env[name]?.trim() ?? "";

  const contractAddress = get("VITE_CONTRACT_ADDRESS").toLowerCase();
  if (contractAddress === "") errors.push({ name: "VITE_CONTRACT_ADDRESS", problem: "missing" });
  else if (!/^[0-9a-f]{64}$/.test(contractAddress)) {
    errors.push({ name: "VITE_CONTRACT_ADDRESS", problem: "contract" });
  }

  const networkId = get("VITE_NETWORK_ID");
  if (networkId === "") errors.push({ name: "VITE_NETWORK_ID", problem: "missing" });
  else if (!(NETWORKS as readonly string[]).includes(networkId)) {
    errors.push({ name: "VITE_NETWORK_ID", problem: "network" });
  }

  const provers = list(get("VITE_PROVERS") || "device", PROVERS);
  if (!provers.ok) errors.push({ name: "VITE_PROVERS", problem: provers.problem });
  const payers = list(get("VITE_PAYERS") || "hrdf", PAYERS);
  if (!payers.ok) errors.push({ name: "VITE_PAYERS", problem: payers.problem });

  const needsService =
    (provers.ok && provers.value.includes("service")) ||
    (payers.ok && payers.value.includes("hrdf"));
  const rawService = get("VITE_HRDF_SERVICE");
  let hrdfService: string | null = null;
  if (rawService !== "") {
    const checked = serviceUrl(rawService);
    if (checked.ok) hrdfService = checked.value;
    else errors.push({ name: "VITE_HRDF_SERVICE", problem: checked.problem });
  } else if (needsService) {
    errors.push({ name: "VITE_HRDF_SERVICE", problem: "missing" });
  }

  // Optional: the circuits' files stay beside the page unless the build names another host.
  const rawZk = get("VITE_ZK_URL");
  let zkUrl: string | null = null;
  if (rawZk !== "") {
    const checked = serviceUrl(rawZk);
    if (checked.ok) zkUrl = checked.value;
    else errors.push({ name: "VITE_ZK_URL", problem: checked.problem });
  }

  // Optional: a web client ID from the Google Cloud console, <number>-<id>.apps.googleusercontent.com.
  const rawGoogle = get("VITE_GOOGLE_CLIENT_ID");
  let googleClientId: string | null = null;
  if (rawGoogle !== "") {
    if (/^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$/.test(rawGoogle))
      googleClientId = rawGoogle;
    else errors.push({ name: "VITE_GOOGLE_CLIENT_ID", problem: "google client" });
  }

  // Optional: disable the HRDF administrator route on public patient/clinic builds.
  const rawAdmin = get("VITE_ADMIN_ENABLED").toLowerCase();
  let adminEnabled = true;
  if (rawAdmin === "false") adminEnabled = false;
  else if (rawAdmin !== "" && rawAdmin !== "true") {
    errors.push({ name: "VITE_ADMIN_ENABLED", problem: "boolean" });
  }

  if (errors.length > 0 || !provers.ok || !payers.ok) return { ok: false, errors };
  return {
    ok: true,
    settings: {
      contractAddress,
      networkId: networkId as NetworkId,
      provers: provers.value,
      payers: payers.value,
      hrdfService: needsService ? hrdfService : null,
      zkUrl,
      googleClientId,
      adminEnabled,
    },
  };
}

/** The settings this page was built with. */
export const buildSettings = (): SettingsResult =>
  readSettings({
    VITE_CONTRACT_ADDRESS: import.meta.env.VITE_CONTRACT_ADDRESS,
    VITE_NETWORK_ID: import.meta.env.VITE_NETWORK_ID,
    VITE_PROVERS: import.meta.env.VITE_PROVERS,
    VITE_PAYERS: import.meta.env.VITE_PAYERS,
    VITE_HRDF_SERVICE: import.meta.env.VITE_HRDF_SERVICE,
    VITE_ZK_URL: import.meta.env.VITE_ZK_URL,
    VITE_GOOGLE_CLIENT_ID: import.meta.env.VITE_GOOGLE_CLIENT_ID,
    VITE_ADMIN_ENABLED: import.meta.env.VITE_ADMIN_ENABLED,
  });
