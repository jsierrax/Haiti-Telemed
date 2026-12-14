/**
 * The whole demo on a Midnight network with real proofs, from a new contract and an empty data
 * folder, timing every step. Then a privacy check on what actually went on-chain: every submitted
 * transaction and the final public state are searched, as raw bytes, for every secret, salt,
 * visit pseudonym, record hash and request secret. Values that must be public are searched too,
 * as a control that the search works.
 *
 *   npm run compile:zk && npm run e2e --workspace backend
 *
 * Exits with status 1 if any step or check fails.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hexToBytes } from "@noble/ciphers/utils.js";
import { createExecutor } from "./demo/connect.js";
import { DemoSession, type StepReport } from "./demo/session.js";

const timings: { step: string; seconds: number; result: string }[] = [];
const failures: string[] = [];

async function timed(
  label: string,
  expect: "ok" | "yes" | "no" | "refused",
  run: () => Promise<StepReport>,
) {
  const start = performance.now();
  const report = await run();
  const seconds = Number(((performance.now() - start) / 1000).toFixed(1));
  // The answer the researcher read, from the report's structured message (not its wording).
  const read = report.actions.find((a) => a.key === "eligibility.read")?.params?.answer;
  const answerKey = typeof read === "object" ? read.key : undefined;
  const result = !report.ok
    ? `refused: ${report.refusal}`
    : answerKey === "eligibility.yes"
      ? "yes"
      : answerKey === "eligibility.no"
        ? "no"
        : "ok";
  timings.push({ step: label, seconds, result });
  console.log(`  ${label}: ${seconds} s, ${result}`);
  const okResult = expect === "refused" ? !report.ok : result === expect;
  if (!okResult) failures.push(`${label}: expected ${expect}, got ${result}`);
}

const total = performance.now();
const executor = await createExecutor(false, (m) => console.log(m));
const session = await DemoSession.open(executor, mkdtempSync(join(tmpdir(), "telesphoros-e2e-")));
try {
  console.log("\nSteps (real proofs):");
  await timed("set up (deploy, 2 clinics, study)", "ok", () => session.setup());
  await timed("1. record visit, SYN-0001", "ok", () => session.recordVisit("patient1"));
  await timed("2. consent, SYN-0001", "ok", () => session.grantConsent("patient1"));
  await timed("3. eligibility, SYN-0001", "yes", () => session.checkEligibility("patient1"));
  await timed("4. withdraw consent, SYN-0001", "ok", () => session.revokeConsent("patient1"));
  await timed("3 again after withdrawal", "refused", () => session.checkEligibility("patient1"));
  await timed("1. record visit, SYN-0002", "ok", () => session.recordVisit("patient2"));
  await timed("2. consent, SYN-0002", "ok", () => session.grantConsent("patient2"));
  await timed("3. eligibility, SYN-0002", "no", () => session.checkEligibility("patient2"));

  console.log("\nPrivacy check of what went on-chain:");
  const { secrets, expected } = session.privacyProbe();
  const blobs = [
    ...session.submitted.map((s, i) => ({
      name: `tx ${i + 1} (${s.step})`,
      bytes: Buffer.from(s.receipt.txBytes),
    })),
    { name: "final public state", bytes: Buffer.from(await executor.publicStateBytes()) },
  ];
  if (session.submitted.some((s) => s.receipt.txBytes.length === 0)) {
    failures.push("a submitted transaction has no bytes to check");
  }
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
    if (!found) failures.push(`control failed: ${name} not found, so the search is not working`);
  }

  console.log("\nTimings:");
  console.table(timings);
  console.log(
    `Total: ${((performance.now() - total) / 1000).toFixed(0)} s on ${session.network}, contract ${session.contractAddress}`,
  );
} finally {
  await session.close();
}

if (failures.length) {
  console.error(`\nFAILED:\n${failures.map((f) => `  - ${f}`).join("\n")}`);
  process.exit(1);
}
console.log("\nAll steps and privacy checks passed.");
process.exit(0);
