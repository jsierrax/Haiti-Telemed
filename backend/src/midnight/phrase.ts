import { readFileSync } from "node:fs";
import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

/**
 * Wallet phrases: 24 BIP-39 words (256 bits of entropy), the form Lace shows and imports. The
 * master seed is the standard BIP-39 seed of the phrase with no passphrase; the wallet SDK derives
 * the shielded, unshielded and DUST keys from it (WalletSeeds.fromMasterSeed, account 0).
 */

/** A new random 24-word phrase, from the platform's cryptographic random source. */
export function newPhrase(): string {
  return generateMnemonic(wordlist, 256);
}

/** The phrase with its spacing made regular, or an error if it isn't a valid BIP-39 phrase. */
export function normalizePhrase(phrase: string, source = "The phrase"): string {
  const words = phrase.trim().replace(/\s+/g, " ");
  if (!validateMnemonic(words, wordlist)) throw new Error(`${source} is not a valid phrase`);
  return words;
}

/** The master seed (hex) of a phrase. */
export function phraseToSeed(phrase: string): string {
  return Buffer.from(mnemonicToSeedSync(normalizePhrase(phrase))).toString("hex");
}

/** Reads a phrase file written by `npm run wallet:new`: the words on the first non-comment line. */
export function readPhraseFile(path: string): string {
  const line = readFileSync(path, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l !== "" && !l.startsWith("#"));
  if (!line) throw new Error(`${path} has no phrase in it`);
  return normalizePhrase(line, `The phrase in ${path}`);
}
