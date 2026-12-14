import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newPhrase, normalizePhrase, phraseToSeed, readPhraseFile } from "./phrase.js";

// The valid 24-word phrase for all-zero entropy (a public BIP-39 test vector: never fund it).
const VECTOR =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon " +
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon " +
  "abandon art";

describe("wallet phrases", () => {
  it("makes 24 valid words, different each time", () => {
    const a = newPhrase();
    expect(a.split(" ")).toHaveLength(24);
    expect(normalizePhrase(a)).toBe(a);
    expect(newPhrase()).not.toBe(a);
  });

  it("derives the standard BIP-39 seed, whatever the spacing", () => {
    const seed = phraseToSeed(VECTOR);
    expect(seed).toHaveLength(128);
    expect(phraseToSeed(`  ${VECTOR.replaceAll(" ", "\n  ")}  `)).toBe(seed);
  });

  it("refuses a phrase with a wrong word or checksum", () => {
    expect(() => phraseToSeed(VECTOR.replace("art", "abandon"))).toThrow("not a valid phrase");
    expect(() => normalizePhrase("not a phrase", "WALLET_PHRASE")).toThrow(
      "WALLET_PHRASE is not a valid phrase",
    );
  });

  it("reads the phrase from a file, skipping comments", () => {
    const file = join(mkdtempSync(join(tmpdir(), "phrase-")), "wallet.txt");
    writeFileSync(file, `# a comment\n\n${VECTOR}\n`);
    expect(readPhraseFile(file)).toBe(VECTOR);
    writeFileSync(file, "# only a comment\n");
    expect(() => readPhraseFile(file)).toThrow("has no phrase");
  });
});
