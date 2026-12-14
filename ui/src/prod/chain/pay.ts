/*
  Who pays, when it is the person's own wallet: it balances the proven transaction with DUST for
  the fee, binds it and submits it. The other payers (HRDF's fee service, the researcher through a
  proof file) come with their own pages.
*/
import { Transaction } from "@midnight-ntwrk/midnight-js-protocol/v9";
import { fromHex } from "../vault";
import type { Connection } from "../wallet";

/** The transaction's identifier, as the indexer lists it. */
export function transactionId(finalizedHex: string): string {
  const tx = Transaction.deserialize("signature", "proof", "binding", fromHex(finalizedHex));
  const id = tx.identifiers()[0];
  if (!id) throw new Error("the transaction has no identifier");
  return id;
}

/** The wallet pays the fee and submits. Returns the transaction's identifier. */
export async function payWithWallet(connection: Connection, provenHex: string): Promise<string> {
  const balanced = await connection.api.balanceUnsealedTransaction(provenHex);
  await connection.api.submitTransaction(balanced.tx);
  return transactionId(balanced.tx);
}
