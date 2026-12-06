import { createConstructorContext } from "@midnight-ntwrk/compact-runtime";
import { Contract } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { type PrivateState, witnesses } from "@telesphoros/contract/witnesses";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readSettings, type Settings } from "../settings";
import { toHex } from "../vault";
import type { Connection } from "../wallet";
import { forgetRejectedIndexers, IndexerError, readLedger } from "./indexer";
import { readUrlOf } from "./read";

const makeSettings = (hrdfService?: string): Settings => {
  const res = readSettings({
    VITE_CONTRACT_ADDRESS: "ab".repeat(32),
    VITE_NETWORK_ID: "preprod",
    VITE_PAYERS: hrdfService ? "hrdf,own" : "own",
    ...(hrdfService ? { VITE_HRDF_SERVICE: hrdfService } : {}),
  });
  if (!res.ok) throw new Error(res.errors.map((e) => e.name).join(", "));
  return res.settings;
};

const fakeConnection = (indexerUri: string): Connection =>
  ({
    config: { indexerUri },
  }) as unknown as Connection;

let initialHex = "";

beforeAll(async () => {
  const { currentContractState } = await new Contract<PrivateState>(witnesses).initialState(
    createConstructorContext({ secretKey: new Uint8Array(32), visit: null }, "00".repeat(32)),
    new Uint8Array(32),
  );
  initialHex = toHex(currentContractState.serialize());
});

const okResponse = () =>
  new Response(
    JSON.stringify({
      data: {
        contractAction: {
          state: initialHex,
          zswapState: "",
          transaction: { block: { ledgerParameters: "", protocolVersion: 9 } },
        },
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );

beforeEach(() => {
  forgetRejectedIndexers();
});

describe("readUrlOf", () => {
  it("returns the wallet indexer with HRDF's proxy as fallback when both are available", () => {
    const withHrdf = makeSettings("https://hrdf.test");
    const withoutHrdf = makeSettings();
    const conn = fakeConnection("https://wallet.test/graphql");

    expect(readUrlOf(withoutHrdf, null)).toBeNull();
    expect(readUrlOf(withHrdf, null)).toBe("https://hrdf.test/v1/indexer");
    expect(readUrlOf(withoutHrdf, conn)).toBe("https://wallet.test/graphql");
    expect(readUrlOf(withHrdf, conn)).toEqual([
      "https://wallet.test/graphql",
      "https://hrdf.test/v1/indexer",
    ]);
  });
});

describe("indexer fallback", () => {
  it("falls back to HRDF's proxy on HTTP 401 and skips the refused indexer on later reads", async () => {
    const seen: string[] = [];
    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      seen.push(url);
      if (url.includes("wallet.test")) return new Response("unauthorized", { status: 401 });
      return okResponse();
    };
    const urls = ["https://wallet.test/graphql?session_token=old", "https://hrdf.test/v1/indexer"];

    const first = await readLedger(urls, "ab".repeat(32), fetchFn);
    expect(first.registered.size()).toBe(0n);
    expect(seen).toEqual([
      "https://wallet.test/graphql?session_token=old",
      "https://hrdf.test/v1/indexer",
    ]);

    seen.length = 0;
    const second = await readLedger(urls, "ab".repeat(32), fetchFn);
    expect(second.registered.size()).toBe(0n);
    expect(seen).toEqual(["https://hrdf.test/v1/indexer"]);
  });

  it("still throws HTTP 401 when there is no fallback", async () => {
    const fetchFn: typeof fetch = async () => new Response("unauthorized", { status: 401 });

    await expect(
      readLedger("https://wallet.test/graphql", "ab".repeat(32), fetchFn),
    ).rejects.toThrow(new IndexerError("unreachable", "HTTP 401", 401));
  });

  it("does not hide a missing contract behind a fallback", async () => {
    const seen: string[] = [];
    const fetchFn: typeof fetch = async (input) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ data: { contractAction: null } }), { status: 200 });
    };

    await expect(
      readLedger(
        ["https://wallet.test/graphql", "https://hrdf.test/v1/indexer"],
        "ab".repeat(32),
        fetchFn,
      ),
    ).rejects.toThrow(new IndexerError("no contract", "ab".repeat(32)));
    expect(seen).toEqual(["https://wallet.test/graphql"]);
  });
});
