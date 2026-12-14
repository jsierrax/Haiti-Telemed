/**
 * The demo's backend for the web page: the API in src/http/app.ts around one DemoSession, and the
 * built page itself (ui/dist) when it exists.
 *
 *   npm run serve                     local devnet (real proofs)
 *   npm run serve -- --simulate       no network: the circuits run locally, without proofs
 *   npm run serve -- --network preprod
 *   npm run serve -- --fresh          start a new contract instead of the saved one
 *
 * LOCAL USE ONLY: it listens on 127.0.0.1 and holds every party's secrets for the demo.
 */
import { createServer } from "node:http";
import { join } from "node:path";
import { SYNTHETIC_NOTICE } from "./data/synthetic.js";
import { createExecutor } from "./demo/connect.js";
import { DemoSession } from "./demo/session.js";
import { createApp, newState } from "./http/app.js";

const args = process.argv.slice(2);
const simulate = args.includes("--simulate");
const fresh = args.includes("--fresh");
const networkFlag = args.indexOf("--network");
if (networkFlag !== -1 && args[networkFlag + 1]) {
  process.env.MIDNIGHT_NETWORK = args[networkFlag + 1];
}
const PORT = Number(process.env.PORT ?? 8787);
const DATA = join(import.meta.dirname, "..", "..", ".demo-data");
const DIST = join(import.meta.dirname, "..", "..", "ui", "dist");

const state = newState(simulate ? "simulator" : (process.env.MIDNIGHT_NETWORK ?? "undeployed"));
const server = createServer(createApp(state, DIST));

server.listen(PORT, "127.0.0.1", () => {
  console.log(`${SYNTHETIC_NOTICE}\nDemo backend on http://127.0.0.1:${PORT}`);
});

createExecutor(simulate, (message) => {
  state.starting = message;
  console.log(message);
})
  .then((executor) => DemoSession.open(executor, DATA, fresh))
  .then((opened) => {
    state.session = opened;
    state.starting = null;
    console.log(
      `Ready on ${opened.network}${opened.contractAddress ? `, contract ${opened.contractAddress}` : ""}.`,
    );
  })
  .catch((err: unknown) => {
    state.starting = `Could not start: ${err instanceof Error ? err.message : err}`;
    console.error(state.starting);
  });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await state.session?.close().catch(() => {});
    process.exit(0);
  });
}
