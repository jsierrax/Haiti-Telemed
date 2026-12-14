/*
  HRDF's fee service, for a patient who has no wallet (backend/src/hrdf/service.ts): it pays for a
  proven transaction and submits it. It accepts only a single call to a patient's circuit.
*/

/** The service turned the request down, or couldn't be reached: its message is safe to show. */
export class ServiceError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

/** HRDF pays the fee and submits. Returns the transaction's identifier. */
export async function payWithHrdf(service: string, provenHex: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${service}/v1/pay`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tx: provenHex }),
    });
  } catch (err) {
    throw new ServiceError(0, String(err));
  }
  const body = (await res.json().catch(() => ({}))) as { txId?: string; error?: string };
  if (!res.ok || !body.txId) throw new ServiceError(res.status, body.error ?? `HTTP ${res.status}`);
  return body.txId;
}
