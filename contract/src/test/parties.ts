import { randomBytes } from "node:crypto";
import { Contract, pureCircuits, type VisitRecord } from "../managed/telesphoros/contract/index.js";
import { type Rest, Simulator } from "../simulator.js";
import { newPrivateState, type PrivateState, witnesses } from "../witnesses.js";

export const random = (n: number) => new Uint8Array(randomBytes(n));

/** Someone with their own device: the administrator, a clinic, a researcher or a patient. */
export class Party {
  state: PrivateState;
  readonly coinKey = randomBytes(32).toString("hex");

  constructor(readonly name: string) {
    this.state = newPrivateState(random);
  }

  get adminId() {
    return pureCircuits.adminId(this.state.secretKey);
  }

  get clinicId() {
    return pureCircuits.clinicId(this.state.secretKey);
  }

  get researcherId() {
    return pureCircuits.researcherId(this.state.secretKey);
  }

  /** The patient's visit pseudonym at the clinic whose ID is `clinicId`. */
  patientRefAt(clinicId: Uint8Array) {
    return pureCircuits.patientRef(this.state.secretKey, clinicId);
  }
}

export type Sim = Simulator<PrivateState, Contract<PrivateState>>;

/** A fresh contract administered by `admin`. */
export function deploy(admin: Party): Promise<Sim> {
  return Simulator.deploy(new Contract(witnesses), admin.state, admin.adminId);
}

/** Runs a circuit as `party`, with their private state, and keeps the state it returns. */
export async function by<K extends keyof Contract<PrivateState>["circuits"] & string>(
  sim: Sim,
  party: Party,
  circuit: K,
  ...args: Rest<Contract<PrivateState>["circuits"][K]>
) {
  sim.as(party.coinKey, party.state);
  const result = await sim.call(circuit, ...args);
  party.state = sim.privateState;
  return result;
}

/**
 * `researcher` opens an eligibility request for `study` and returns its secret, which it would
 * hand to the patient off-chain.
 */
export async function ask(sim: Sim, researcher: Party, study: Uint8Array): Promise<Uint8Array> {
  const secret = random(32);
  await by(sim, researcher, "openRequest", pureCircuits.requestKey(secret, study));
  return secret;
}

/** A synthetic visit with a glucose value of `glucose` mg/dL; the other values are normal. */
export function visit(glucose: bigint): VisitRecord {
  return {
    heartRate: 78n,
    oxygen: 98n,
    respiratoryRate: 16n,
    systolic: 124n,
    diastolic: 81n,
    temperature: 369n,
    bmi: 243n,
    hematocrit: 412n,
    glucose,
    hdl: 52n,
    ldl: 118n,
    hemoglobin: 136n,
    creatinine: 92n,
    details: new Uint8Array(32).fill(7),
  };
}
