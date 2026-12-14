import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ClaimRewardsTransaction,
  ContractCall,
  ContractDeploy,
  ContractState,
  createShieldedCoinInfo,
  Intent,
  sampleCoinPublicKey,
  sampleEncryptionPublicKey,
  sampleSigningKey,
  sampleUserAddress,
  shieldedToken,
  signatureVerifyingKey,
  Transaction,
  UnshieldedOffer,
  unshieldedToken,
  ZswapOffer,
  ZswapOutput,
} from "@midnight-ntwrk/midnight-js-protocol/v9";
import { describe, expect, it } from "vitest";
import { PATIENT_CIRCUITS, parseProven, refuseToPay, SPONSORED_CIRCUITS } from "./refuse.js";

/*
  Every refusal of HRDF's fee service. The patient's and the administrator's calls are real
  proven transactions from the devnet (fixtures/, captured by ui/e2e/capture.spec.ts); the others
  are built here with the ledger's API, one thing at a time.
*/

const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, "fixtures", name), "utf8").trim();
const CONTRACT = fixture("contract.txt");
const NETWORK = "undeployed";
const ttl = () => new Date(Date.now() + 60_000);

const proven = (name: string) => {
  const tx = parseProven(fixture(`${name}.hex`));
  if (!tx) throw new Error(`fixture ${name} isn't a proven transaction`);
  return tx;
};

describe("what HRDF's service pays for", () => {
  it("a patient's consent on this contract", () => {
    expect(refuseToPay(proven("grantConsent"), CONTRACT)).toBeNull();
  });

  it("an approved researcher's openRequest on this contract, but not clinic or admin circuits", () => {
    const fakeCallTx = (entryPoint: string, address = CONTRACT) => {
      const call = Object.create(ContractCall.prototype, {
        address: { value: address },
        entryPoint: { value: entryPoint },
      });
      return {
        rewards: undefined,
        guaranteedOffer: undefined,
        fallibleOffer: undefined,
        intents: new Map([
          [
            1,
            {
              guaranteedUnshieldedOffer: undefined,
              fallibleUnshieldedOffer: undefined,
              dustActions: undefined,
              actions: [call],
            },
          ],
        ]),
      } as unknown as Parameters<typeof refuseToPay>[0];
    };
    expect(SPONSORED_CIRCUITS).toContain("openRequest");
    expect(refuseToPay(fakeCallTx("openRequest"), CONTRACT)).toBeNull();
    expect(refuseToPay(fakeCallTx("openRequest"), CONTRACT, PATIENT_CIRCUITS)).toBe(
      "the circuit openRequest",
    );
    expect(refuseToPay(fakeCallTx("recordVisit"), CONTRACT)).toBe("the circuit recordVisit");
    expect(refuseToPay(fakeCallTx("approveResearcher"), CONTRACT)).toBe(
      "the circuit approveResearcher",
    );
  });

  it("not another circuit: the administrator's", () => {
    expect(refuseToPay(proven("createStudy"), CONTRACT)).toBe("the circuit createStudy");
  });

  it("not a call on another contract", () => {
    expect(refuseToPay(proven("grantConsent"), "cd".repeat(32))).toBe("another contract");
  });

  it("not a circuit outside the list it is given", () => {
    expect(refuseToPay(proven("grantConsent"), CONTRACT, ["proveEligibility"])).toBe(
      "the circuit grantConsent",
    );
  });

  it("not several actions, nor several intents", () => {
    const two = proven("grantConsent").merge(proven("createStudy"));
    expect(refuseToPay(two, CONTRACT)).toMatch(/^not exactly one (intent|action)$/);
  });

  it("not shielded coins", () => {
    const coin = createShieldedCoinInfo(shieldedToken().raw, 10n);
    const output = ZswapOutput.new(coin, 0, sampleCoinPublicKey(), sampleEncryptionPublicKey());
    const offer = ZswapOffer.fromOutput(output, shieldedToken().raw, 10n);
    expect(refuseToPay(Transaction.fromParts(NETWORK, offer), CONTRACT)).toBe("shielded coins");
    expect(refuseToPay(Transaction.fromParts(NETWORK, undefined, offer), CONTRACT)).toBe(
      "shielded coins",
    );
  });

  it("not unshielded coins", () => {
    const intent = Intent.new(ttl());
    intent.guaranteedUnshieldedOffer = UnshieldedOffer.new(
      [],
      [{ value: 10n, owner: sampleUserAddress(), type: unshieldedToken().raw }],
      [],
    );
    expect(
      refuseToPay(Transaction.fromParts(NETWORK, undefined, undefined, intent), CONTRACT),
    ).toBe("unshielded coins");
  });

  it("not a rewards claim", () => {
    const claim = ClaimRewardsTransaction.new(
      NETWORK,
      10n,
      signatureVerifyingKey(sampleSigningKey()),
      "00".repeat(32),
      "Reward",
    );
    expect(refuseToPay(Transaction.fromRewards(claim), CONTRACT)).toBe("a rewards claim");
  });

  it("not a deployment", () => {
    const intent = Intent.new(ttl()).addDeploy(new ContractDeploy(new ContractState()));
    expect(
      refuseToPay(Transaction.fromParts(NETWORK, undefined, undefined, intent), CONTRACT),
    ).toBe("not a contract call");
  });

  it("not an intent with nothing in it, nor a transaction with no intent", () => {
    const empty = Transaction.fromParts(NETWORK, undefined, undefined, Intent.new(ttl()));
    expect(refuseToPay(empty, CONTRACT)).toBe("not exactly one action");
    expect(refuseToPay(Transaction.fromParts(NETWORK), CONTRACT)).toBe("not exactly one intent");
  });

  it("not a transaction that doesn't parse", () => {
    expect(parseProven(fixture("grantConsent.hex").slice(0, 200))).toBeNull();
  });
});
