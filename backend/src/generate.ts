/**
 * Writes a reproducible set of synthetic visits to .demo-data/synthetic-visits.json.
 *
 *   npm run generate -- [count] [seed]      (defaults: 10 visits, seed "telesphoros-demo")
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generateVisits, SYNTHETIC_NOTICE } from "./data/synthetic.js";

const count = Number(process.argv[2] ?? 10);
const seed = process.argv[3] ?? "telesphoros-demo";
if (!Number.isInteger(count) || count < 2)
  throw new Error("count must be a whole number, at least 2");

const dir = join(import.meta.dirname, "..", "..", ".demo-data");
mkdirSync(dir, { recursive: true });
const file = join(dir, "synthetic-visits.json");
writeFileSync(
  file,
  `${JSON.stringify({ notice: SYNTHETIC_NOTICE, seed, visits: generateVisits(count, seed) }, null, 2)}\n`,
);
console.log(`${SYNTHETIC_NOTICE}\nWrote ${count} visits (seed "${seed}") to ${file}`);
