/**
 * A stand-in wallet for automated browser tests: it answers the DApp Connector calls
 * (@midnightntwrk/dapp-connector-api 4) the way a wallet extension such as Lace would, from a
 * wallet run here with the wallet SDK. The browser tests put it in the page as `window.midnight`
 * (ui/e2e/standin.ts), so the production page is tested against a real wallet without an
 * extension.
 *
 * LOCAL DEVNET AND TESTS ONLY. It approves every request without asking anyone, so it must never
 * hold a funded wallet on a public network.
 *
 * Offline, it only derives its keys and addresses: enough to test connecting. Live, it also syncs
 * with the devnet, so it can report balances and balance, pay and submit transactions.
 */
import { Buffer } from "node:buffer";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as ledger from "@midnight-ntwrk/midnight-js-protocol/v9";
import * as zkir from "@midnight-ntwrk/zkir-v3";
import {
  DustAddress,
  MidnightBech32m,
  ShieldedAddress,
  ShieldedCoinPublicKey,
  ShieldedEncryptionPublicKey,
} from "@midnightntwrk/wallet-sdk";
import * as Rx from "rxjs";
import { network } from "../midnight/network.js";
import {
  balanceProven,
  createWallet,
  deriveKeys,
  ensureDust,
  submitBalanced,
  type WalletContext,
} from "../midnight/wallet.js";

/** The DApp Connector's error, as the page receives it. */
export type ApiError = {
  code: "InternalError" | "Rejected" | "InvalidRequest" | "PermissionRejected" | "Disconnected";
  reason: string;
};

/** Each answer is a value or an error, never a thrown exception: the page rebuilds the error. */
export type Answer = { ok: true; value: unknown } | { ok: false; error: ApiError };

/** Big integers cross to the page tagged, since the binding carries JSON. */
const tag = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? { $bigint: v.toString() } : v)),
  );

/** Public parameters for circuits of size 2^k, from Midnight's server, cached as the proof server does. */
async function params(k: number): Promise<Uint8Array> {
  const dir = join(homedir(), ".cache/midnight/zk-params");
  const file = join(dir, `bls_midnight_2p${k}`);
  try {
    return new Uint8Array(readFileSync(file));
  } catch {}
  const res = await fetch(`https://srs.midnight.network/bls_midnight_2p${k}`);
  if (!res.ok) throw new Error(`public parameters k=${k}: HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, bytes);
  return bytes;
}

/** The circuit's files, as the page's key material provider gave them, in hex. */
type Material = { proverKey: string; verifierKey: string; ir: string };

const fromHex = (hex: string) => new Uint8Array(Buffer.from(hex, "hex"));

/** A prover for one request, with the files the page sent: as a wallet proves for a DApp. */
const proverWith = (location: string, m: Material) =>
  zkir.provingProvider({
    lookupKey: async (loc: string) =>
      loc === location
        ? {
            proverKey: fromHex(m.proverKey),
            verifierKey: fromHex(m.verifierKey),
            ir: fromHex(m.ir),
          }
        : undefined,
    getParams: params,
  });

export type StandinOptions = {
  /** Hex seed. Defaults to the devnet's genesis wallet, funded on the devnet only. */
  readonly seed: string;
  /** Sync with the devnet, to report balances and pay for transactions. */
  readonly live?: boolean;
  /** The network the wallet says it is on. Defaults to the backend's (MIDNIGHT_NETWORK). */
  readonly networkId?: string;
};

export class StandinWallet {
  /** Set by a test: the next `connect` is declined, as if the person said no. */
  declineNext = false;
  /** Set by a test: the next payment fails, as if the wallet couldn't balance it. */
  failNextPayment = false;
  /** Every call the page made, in order, for tests to check. */
  readonly calls: string[] = [];
  private connected = false;

  private constructor(
    readonly networkId: string,
    private readonly addresses: {
      shieldedAddress: string;
      shieldedCoinPublicKey: string;
      shieldedEncryptionPublicKey: string;
      unshieldedAddress: string;
      dustAddress: string;
    },
    private readonly live: WalletContext | null,
  ) {}

  static async create(options: StandinOptions): Promise<StandinWallet> {
    const networkId = options.networkId ?? network.networkId;
    const keys = deriveKeys(options.seed, networkId);
    const zswap = keys.shieldedSecretKeys;
    const dust = keys.dustSecretKey;
    const shielded = new ShieldedAddress(
      new ShieldedCoinPublicKey(Buffer.from(zswap.coinPublicKey, "hex")),
      new ShieldedEncryptionPublicKey(Buffer.from(zswap.encryptionPublicKey, "hex")),
    );
    const addresses = {
      shieldedAddress: MidnightBech32m.encode(networkId, shielded).asString(),
      shieldedCoinPublicKey: zswap.coinPublicKey,
      shieldedEncryptionPublicKey: zswap.encryptionPublicKey,
      unshieldedAddress: keys.unshieldedKeystore.getBech32Address().asString(),
      dustAddress: DustAddress.encodePublicKey(networkId, dust.publicKey),
    };
    let live: WalletContext | null = null;
    if (options.live) {
      live = await createWallet(options.seed);
      await ensureDust(live);
    }
    return new StandinWallet(networkId, addresses, live);
  }

  async stop(): Promise<void> {
    await this.live?.close();
  }

  /** Answers one DApp Connector call from the page. */
  async handle(method: string, args: unknown[]): Promise<Answer> {
    this.calls.push(method);
    try {
      return { ok: true, value: tag(await this.answer(method, args)) };
    } catch (err) {
      if (err && typeof err === "object" && "code" in err && "reason" in err) {
        return { ok: false, error: err as ApiError };
      }
      return {
        ok: false,
        error: { code: "InternalError", reason: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  private needLive(): WalletContext {
    if (!this.live)
      throw { code: "InternalError", reason: "the stand-in wallet is offline" } satisfies ApiError;
    return this.live;
  }

  private synced() {
    return Rx.firstValueFrom(
      this.needLive()
        .wallet.state()
        .pipe(Rx.filter((s) => s.isSynced)),
    );
  }

  private async answer(method: string, args: unknown[]): Promise<unknown> {
    if (method === "connect") {
      if (this.declineNext) {
        this.declineNext = false;
        throw { code: "Rejected", reason: "The user declined the connection" } satisfies ApiError;
      }
      this.connected = true;
      return null;
    }
    if (!this.connected) throw { code: "Disconnected", reason: "not connected" } satisfies ApiError;

    switch (method) {
      case "hintUsage":
        return null;
      case "getConnectionStatus":
        return { status: "connected", networkId: this.networkId };
      case "getConfiguration":
        return {
          indexerUri: network.indexer,
          indexerWsUri: network.indexerWS,
          substrateNodeUri: network.node,
          proverServerUri: network.proofServer,
          networkId: this.networkId,
        };
      case "getShieldedAddresses":
        return {
          shieldedAddress: this.addresses.shieldedAddress,
          shieldedCoinPublicKey: this.addresses.shieldedCoinPublicKey,
          shieldedEncryptionPublicKey: this.addresses.shieldedEncryptionPublicKey,
        };
      case "getUnshieldedAddress":
        return { unshieldedAddress: this.addresses.unshieldedAddress };
      case "getDustAddress":
        return { dustAddress: this.addresses.dustAddress };
      case "getShieldedBalances":
        return (await this.synced()).shielded.balances;
      case "getUnshieldedBalances":
        return (await this.synced()).unshielded.balances;
      case "getDustBalance": {
        const balance = (await this.synced()).dust.balance(new Date());
        return { cap: balance, balance };
      }
      // getProvingProvider's check and prove, called by the page script with the circuit's files.
      case "provingCheck": {
        const [preimage, location, material] = args as [string, string, Material];
        return proverWith(location, material).check(fromHex(preimage), location);
      }
      case "provingProve": {
        const [preimage, location, material, binding] = args as [
          string,
          string,
          Material,
          string | null,
        ];
        const proof = await proverWith(location, material).prove(
          fromHex(preimage),
          location,
          binding === null ? undefined : BigInt(binding),
        );
        return Buffer.from(proof).toString("hex");
      }
      case "balanceUnsealedTransaction": {
        if (this.failNextPayment) {
          this.failNextPayment = false;
          throw {
            code: "InternalError",
            reason: "the wallet couldn't balance the transaction",
          } satisfies ApiError;
        }
        const ctx = this.needLive();
        const tx = ledger.Transaction.deserialize<
          ledger.SignatureEnabled,
          ledger.Proof,
          ledger.PreBinding
        >("signature", "proof", "pre-binding", Buffer.from(String(args[0]), "hex"));
        const done = await balanceProven(ctx, tx, new Date(Date.now() + 30 * 60_000));
        return { tx: Buffer.from(done).toString("hex") };
      }
      case "submitTransaction": {
        const ctx = this.needLive();
        await submitBalanced(ctx, Buffer.from(String(args[0]), "hex"));
        return null;
      }
      default:
        throw {
          code: "InvalidRequest",
          reason: `the stand-in wallet doesn't support ${method}`,
        } satisfies ApiError;
    }
  }
}

/**
 * The script the browser tests run in the page before it loads: it puts the stand-in in
 * `window.midnight`, forwarding each call to `bindingName`, and rebuilds the connector's errors and
 * big integers on the way back.
 */
export const standinPageScript = (bindingName: string, apiVersion = "4.1.0") => `(() => {
  const revive = (_k, v) =>
    v && typeof v === "object" && Object.keys(v).length === 1 && typeof v.$bigint === "string"
      ? BigInt(v.$bigint)
      : v;
  const call = async (method, args) => {
    const answer = await window[${JSON.stringify(bindingName)}](method, args);
    if (answer.ok) return JSON.parse(JSON.stringify(answer.value ?? null), revive);
    const e = new Error(answer.error.reason);
    e.type = "DAppConnectorAPIError";
    e.code = answer.error.code;
    e.reason = answer.error.reason;
    throw e;
  };
  const methods = [
    "getShieldedBalances", "getUnshieldedBalances", "getDustBalance", "getShieldedAddresses",
    "getUnshieldedAddress", "getDustAddress", "getTxHistory", "balanceUnsealedTransaction",
    "balanceSealedTransaction", "makeTransfer", "makeIntent", "signData", "submitTransaction",
    "getConfiguration", "getConnectionStatus", "hintUsage",
  ];
  const api = Object.fromEntries(methods.map((m) => [m, (...args) => call(m, args)]));
  const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  const bytes = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
  // Like a wallet extension: it reads the circuit's files from the page's provider, then proves.
  api.getProvingProvider = async (km) => {
    const material = async (location) => ({
      proverKey: hex(await km.getProverKey(location)),
      verifierKey: hex(await km.getVerifierKey(location)),
      ir: hex(await km.getZKIR(location)),
    });
    return {
      check: async (preimage, location) =>
        (await call("provingCheck", [hex(preimage), location, await material(location)])).map(
          (v) => (v === null ? undefined : v),
        ),
      prove: async (preimage, location, binding) =>
        bytes(
          await call("provingProve", [
            hex(preimage),
            location,
            await material(location),
            binding === undefined ? null : binding.toString(),
          ]),
        ),
    };
  };
  window.midnight = window.midnight || {};
  window.midnight.standin = Object.freeze({
    rdns: "test.telesphoros.standin",
    name: "Stand-in wallet",
    icon: "data:,",
    apiVersion: ${JSON.stringify(apiVersion)},
    connect: async (networkId) => {
      await call("connect", [networkId]);
      return api;
    },
  });
})();`;
