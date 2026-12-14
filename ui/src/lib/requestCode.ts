/**
 * A researcher's request, as handed to the patient: tsr1.<study>.<request secret>, both 64
 * hexadecimal characters. Same format as backend/src/demo/session.ts (requestCodeOf).
 */
export function parseRequestCode(code: string): { study: string; requestSecret: string } | null {
  const m = code.trim().match(/^tsr1\.([0-9a-f]{64})\.([0-9a-f]{64})$/i);
  return m?.[1] && m[2] ? { study: m[1].toLowerCase(), requestSecret: m[2].toLowerCase() } : null;
}

/** A study's name from its ID: the name's bytes, padded with spaces to 32 bytes. */
export function studyNameOf(studyHex: string): string {
  const bytes = new Uint8Array(studyHex.match(/../g)?.map((b) => Number.parseInt(b, 16)) ?? []);
  return new TextDecoder().decode(bytes).replace(/[ \0]+$/, "");
}
