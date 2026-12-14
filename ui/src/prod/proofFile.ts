/*
  "The researcher pays": the patient's page gives a proof file, the proven but unpaid transaction
  of one answer, and the researcher's page checks it, pays and submits it (step 5). The file holds
  no secret: the transaction becomes public anyway once submitted.
*/
const TYPE = "telesphoros-proof";
const FORMAT = 1;

export type ProofFile = {
  readonly type: typeof TYPE;
  readonly format: typeof FORMAT;
  readonly network: string;
  readonly contract: string;
  /** The proven, unbound transaction, in hex. */
  readonly tx: string;
};

export const makeProofFile = (network: string, contract: string, tx: string): ProofFile => ({
  type: TYPE,
  format: FORMAT,
  network,
  contract,
  tx,
});

/** The file read back, or null when the text isn't a proof file. */
export function readProofFile(text: string): ProofFile | null {
  let f: Partial<ProofFile> | null;
  try {
    f = JSON.parse(text) as Partial<ProofFile> | null;
  } catch {
    return null;
  }
  if (!f || f.type !== TYPE || f.format !== FORMAT) return null;
  if (typeof f.network !== "string" || typeof f.contract !== "string") return null;
  if (typeof f.tx !== "string" || !/^(?:[0-9a-f]{2})+$/.test(f.tx)) return null;
  return f as ProofFile;
}

/** Offers the file to the browser as a download. */
export function downloadText(text: string, fileName: string, type = "application/json") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
