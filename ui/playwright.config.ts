import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { defineConfig } from "@playwright/test";

/*
  Real-browser tests of the production page (e2e/). The page is built with test settings and served
  by `vite preview`, as it would be in production; the Vite dev server also runs, so tests can load
  a module of the page on its own. On NixOS, run them in nix-shell, which points Playwright at the
  Nix browsers. With DEVNET=1, the tests that need the local devnet run too.
*/
export const SETTINGS = {
  VITE_CONTRACT_ADDRESS: "ab411245a0dd7bc0721a388b07441d3b4e49303b324222d539c113d291ac3b38",
  VITE_NETWORK_ID: "undeployed",
  VITE_PROVERS: "device,wallet,service",
  VITE_PAYERS: "hrdf,researcher,own",
  VITE_HRDF_SERVICE: "http://127.0.0.1:8790",
  // Google Drive backups (src/prod/backup/googleDrive.ts); e2e/google-drive.spec.ts stands in for
  // Google's servers, so the ID is never sent to Google.
  VITE_GOOGLE_CLIENT_ID: "123456789012-telesphorostest.apps.googleusercontent.com",
  // The circuits' files from another host, as on Cloudflare R2 (chain/zk-base.ts): set it to a
  // server of ui/prod/public/zk that allows these pages' origins by CORS.
  ...(process.env.VITE_ZK_URL ? { VITE_ZK_URL: process.env.VITE_ZK_URL } : {}),
};

/*
  With DEVNET=1, the page is built for the contract from `npm run devnet:contract`, and HRDF's
  service runs for it (backend/src/hrdf), paying with the devnet's second pre-funded wallet and
  passing proving requests on to the devnet's proof server.
*/
const devnetFile = new URL("./e2e/.devnet.json", import.meta.url);
const devnet =
  process.env.DEVNET === "1" && existsSync(devnetFile)
    ? (JSON.parse(readFileSync(devnetFile, "utf8")) as { contractAddress: string })
    : null;
if (devnet) SETTINGS.VITE_CONTRACT_ADDRESS = devnet.contractAddress;

const hrdfService = devnet
  ? [
      {
        command: "npm run hrdf --workspace backend",
        cwd: "..",
        url: "http://127.0.0.1:8790/v1/status",
        env: {
          CONTRACT_ADDRESS: devnet.contractAddress,
          HRDF_ORIGINS: "http://localhost:4174,http://localhost:5174",
          // A fresh count for each run, so test runs don't add up against the daily limit.
          HRDF_LIMIT_FILE: `${tmpdir()}/telesphoros-hrdf-limit-${Date.now()}.json`,
        },
        timeout: 300_000,
        stdout: "pipe" as const,
      },
    ]
  : [];

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 120_000,
  reporter: "list",
  // A click or a fill that can't find its element fails after a minute, rather than waiting until
  // the whole test times out. Waiting for a proof sets its own longer timeout.
  use: { browserName: "chromium", baseURL: "http://localhost:4174", actionTimeout: 60_000 },
  webServer: [
    ...hrdfService,
    {
      // With PAGE_CSP=1, the built page is served with the headers Cloudflare Pages would send
      // (scripts/page-headers.mjs), allowing the local devnet's and HRDF's plain-HTTP addresses.
      command:
        process.env.PAGE_CSP === "1"
          ? "npm run build:prod && node ../scripts/page-headers.mjs dist-prod" +
            " --connect http://127.0.0.1:8790 --connect http://127.0.0.1:8088" +
            " --connect ws://127.0.0.1:8088 --connect http://127.0.0.1:6300" +
            " --connect http://localhost:5174 --connect ws://localhost:5174" +
            `${process.env.VITE_ZK_URL ? ` --connect ${process.env.VITE_ZK_URL}` : ""}` +
            " && PAGE_HEADERS=dist-prod/_headers vite preview --config vite.prod.config.ts --port 4174 --strictPort"
          : "npm run build:prod && vite preview --config vite.prod.config.ts --port 4174 --strictPort",
      url: "http://localhost:4174",
      env: SETTINGS,
      timeout: 120_000,
    },
    {
      command: "vite --config vite.prod.config.ts --port 5174 --strictPort",
      url: "http://localhost:5174",
      env: SETTINGS,
    },
  ],
});
