/**
 * The whole flow through the party pages' API, on a Midnight network with real proofs: each step
 * is the request the administrator's, clinic's, patient's or researcher's page sends. Then the
 * same privacy check as src/e2e.ts on every submitted transaction and the public state.
 *
 *   npm run compile:zk && npm run e2e:parties --workspace backend
 *
 * Exits with status 1 if any step or check fails.
 */
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hexToBytes } from "@noble/ciphers/utils.js";
import { inputFromVisit } from "./data/entry.js";
import { generateVisits } from "./data/synthetic.js";
import { createExecutor } from "./demo/connect.js";
import { DemoSession } from "./demo/session.js";
import { createApp, newState } from "./http/app.js";

const timings: { step: string; seconds: number; result: string }[] = [];
const failures: string[] = [];

const executor = await createExecutor(false, (m) => console.log(m));
const state = newState(executor.network);
state.session = await DemoSession.open(
  executor,
  mkdtempSync(join(tmpdir(), "telesphoros-parties-")),
);
state.starting = null;
const server = createServer(createApp(state, join(tmpdir(), "no-page")));
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

/** Runs one page's request, times it, and checks its outcome. */
async function step(label: string, expect: string, run: () => Promise<string>) {
  const start = performance.now();
  const result = await run();
  const seconds = Number(((performance.now() - start) / 1000).toFixed(1));
  timings.push({ step: label, seconds, result });
  console.log(`  ${label}: ${seconds} s, ${result}`);
  if (result !== expect) failures.push(`${label}: expected ${expect}, got ${result}`);
}

const okOf = (r: Record<string, unknown>) => (r.ok ? "ok" : `refused: ${r.refusal}`);
const answerOf = async (code: string) => {
  const { requests } = (await call("GET", "/api/researcher/requests")) as {
    requests: { code: string; answer: { eligible: boolean } | "other study" | null }[];
  };
  const answer = requests.find((r) => r.code === code)?.answer;
  if (answer === "other study") return answer;
  return answer ? (answer.eligible ? "yes" : "no") : "waiting";
};
const typed = (n: number, glucose: number) => {
  const visit = generateVisits(10, "e2e-parties")[n];
  if (!visit) throw new Error("no example visit");
  const input = inputFromVisit(visit);
  return { ...input, values: { ...input.values, glucose: String(glucose) } };
};

const total = performance.now();
try {
  console.log("\nThrough each party's page (real proofs):");
  await step("administrator: set up", "ok", async () => okOf(await call("POST", "/api/setup")));
  let study = "";
  await step("administrator: open a study", "ok", async () => {
    const r = await call("POST", "/api/admin/studies", {
      name: "Party flow study",
      glucoseThreshold: 130,
    });
    const { studies } = (await call("GET", "/api/researcher/studies")) as {
      studies: { id: string; name: string }[];
    };
    study = studies.find((s) => s.name === "Party flow study")?.id ?? "";
    return okOf(r);
  });
  const card = async (p: string, clinic: string) =>
    ((await call("GET", `/api/patient/${p}/card?clinic=${clinic}`)) as { patientRef: string })
      .patientRef;
  await step("clinic: record a typed visit, glucose 170", "ok", async () => {
    const r = await call("POST", "/api/clinic/hospital/visits", {
      patientRef: await card("patient1", "hospital"),
      visit: typed(1, 170),
    });
    return okOf(r.report as Record<string, unknown>);
  });
  await step("clinic: record a typed visit, glucose 95", "ok", async () => {
    const r = await call("POST", "/api/clinic/satellite/visits", {
      patientRef: await card("patient2", "satellite"),
      visit: typed(2, 95),
    });
    return okOf(r.report as Record<string, unknown>);
  });
  await step("patient 1: consent", "ok", async () =>
    okOf(await call("POST", `/api/patient/patient1/consents/${study}`)),
  );
  const ask = async () =>
    ((await call("POST", "/api/researcher/requests", { study })) as { code: string }).code;
  const first = await ask();
  await step("patient 1: answer the researcher's request", "ok", async () =>
    okOf(await call("POST", "/api/patient/patient1/answers", { code: first })),
  );
  await step("researcher: read the answer", "yes", () => answerOf(first));
  await step("patient 1: withdraw consent", "ok", async () =>
    okOf(await call("DELETE", `/api/patient/patient1/consents/${study}`)),
  );
  const second = await ask();
  await step("patient 1: answer again", "refused: no active consent for this study", async () =>
    okOf(await call("POST", "/api/patient/patient1/answers", { code: second })),
  );
  await step("researcher: read it", "waiting", () => answerOf(second));
  await step("patient 2: consent", "ok", async () =>
    okOf(await call("POST", `/api/patient/patient2/consents/${study}`)),
  );
  const third = await ask();
  await step("patient 2: answer", "ok", async () =>
    okOf(await call("POST", "/api/patient/patient2/answers", { code: third })),
  );
  await step("researcher: read the answer", "no", () => answerOf(third));

  console.log("\nPrivacy check of what went on-chain:");
  const session = state.session;
  const { secrets, expected } = session.privacyProbe();
  const blobs = [
    ...session.submitted.map((s, i) => ({
      name: `tx ${i + 1} (${s.step})`,
      bytes: Buffer.from(s.receipt.txBytes),
    })),
    { name: "final public state", bytes: Buffer.from(await executor.publicStateBytes()) },
  ];
  const all = Buffer.concat(blobs.map((b) => b.bytes));
  console.log(
    `  searched ${blobs.length - 1} transactions and the public state, ${all.length} bytes`,
  );
  for (const [name, value] of Object.entries(secrets)) {
    const hit = blobs.find((b) => b.bytes.indexOf(Buffer.from(hexToBytes(value))) !== -1);
    console.log(`  ${hit ? "FOUND  " : "absent "} ${name}${hit ? ` in ${hit.name}` : ""}`);
    if (hit) failures.push(`${name} is public, in ${hit.name}`);
  }
  for (const [name, value] of Object.entries(expected)) {
    const found = all.indexOf(Buffer.from(hexToBytes(value))) !== -1;
    console.log(`  ${found ? "found  " : "MISSING"} ${name} (control: must be public)`);
    if (!found) failures.push(`control failed: ${name} not found`);
  }

  console.log("\nTimings:");
  console.table(timings);
  console.log(`Total: ${((performance.now() - total) / 1000).toFixed(0)} s on ${session.network}`);
} catch (err) {
  failures.push(err instanceof Error ? err.message : String(err));
} finally {
  server.close();
  await state.session.close();
}

if (failures.length) {
  console.error(`\nFAILED:\n${failures.map((f) => `  - ${f}`).join("\n")}`);
  process.exit(1);
}
console.log("\nAll steps through the party pages and all privacy checks passed.");
process.exit(0);
