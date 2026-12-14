/*
  A study's ID on the ledger is its name in UTF-8, padded with spaces to 32 bytes, as in the demo
  (backend/src/demo/session.ts), so the same study has the same ID on both.
*/

/** The study's ID, or null when the name is empty or longer than 32 bytes. */
export function studyIdOf(name: string): Uint8Array | null {
  const bytes = new TextEncoder().encode(name.trim());
  if (bytes.length === 0 || bytes.length > 32) return null;
  const padded = new Uint8Array(32).fill(0x20);
  padded.set(bytes);
  return padded;
}

/** The study's name, from its ID. */
export const studyNameOf = (id: Uint8Array): string =>
  new TextDecoder().decode(id).replace(/[ \0]+$/, "");
