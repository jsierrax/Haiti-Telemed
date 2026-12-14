/**
 * What an attacker sees, next to what the researcher and the clinic know. The data comes from
 * `attackerView`, shared by the terminal (printView) and the web page. Labels and reasons are in
 * the reader's language; data from the ledger is shown as it is stored.
 */
import { bytesToHex } from "@noble/ciphers/utils.js";
import { type Lang, type MessageKey, type Msg, msg, render } from "../i18n/messages.js";
import { commitmentOf } from "../storage/bundle.js";
import {
  clinicOf,
  type DemoSession,
  GLUCOSE_THRESHOLD,
  type PatientKey,
  partyLabel,
  REF,
  reasonMessage,
} from "./session.js";

export async function attackerView(session: DemoSession, patient: PatientKey, lang: Lang) {
  const ledger = await session.publicView();
  const bundle = session.clinicBundle(patient);
  const ciphertext = session.clinicCiphertext(patient);

  // Tampering: the clinic (or anyone) changes one value of the record after the visit.
  let tamper: {
    original: number;
    changed: number;
    matchesLedger: boolean;
    originalMatches: boolean;
  } | null = null;
  if (bundle) {
    const original = bundle.visit.labs.glucose;
    const changed = original < GLUCOSE_THRESHOLD ? GLUCOSE_THRESHOLD + 20 : original - 1;
    const altered = {
      ...bundle,
      visit: { ...bundle.visit, labs: { ...bundle.visit.labs, glucose: changed } },
    };
    const inTree = async (commitment: Uint8Array) =>
      (await session.ledgerFindVisit(commitment)) !== undefined;
    tamper = {
      original,
      changed,
      originalMatches: await inTree(commitmentOf(bundle)),
      matchesLedger: await inTree(commitmentOf(altered)),
    };
  }

  return {
    lang,
    patient: partyLabel(patient, lang),
    patientRef: render(REF[patient], lang),
    public: ledger,
    researcher: session.requests
      .filter((r) => r.patient === patient)
      .map((r) => {
        const reason = r.refusal ? reasonMessage(r.refusal) : null;
        return {
          requestKey: r.requestKey,
          at: r.at,
          /** "eligible", "not eligible", or null when there is no answer. */
          answer: r.answer ? (r.answer.eligible ? "eligible" : "not eligible") : null,
          participant: r.answer?.participant ?? null,
          /** The contract's reason in the reader's language, or as the contract said it. */
          refusal: reason ? render(reason, lang) : r.refusal,
        };
      }),
    clinic: bundle
      ? {
          name: partyLabel(clinicOf(patient), lang),
          record: bundle.visit,
          salt: bundle.salt,
          commitment: bytesToHex(commitmentOf(bundle)),
          encryptedBytes: ciphertext?.length ?? 0,
          encryptedPreview: ciphertext ? bytesToHex(ciphertext.subarray(0, 48)) : "",
          pseudonymInStudy: session.pseudonym(patient),
          visitPseudonym: bundle.patientRef,
        }
      : null,
    tamper,
  };
}

const rule = (title: string) =>
  console.log(`\n${"─".repeat(4)} ${title} ${"─".repeat(Math.max(0, 70 - title.length))}`);

export async function printView(session: DemoSession, patient: PatientKey, lang: Lang) {
  const view = await attackerView(session, patient, lang);
  const t = (key: MessageKey, params?: Msg["params"]) => render(msg(key, params), lang);
  const p = view.public;
  const out = (indent: number, text: string) => console.log(`${" ".repeat(indent)}${text}`);

  rule(t("view.public.heading"));
  out(2, t("view.public.network", { network: p.network, contract: p.contractAddress ?? "" }));
  out(2, t("view.public.size", { bytes: p.bytes }));
  out(4, t("view.public.admin", { id: p.admin.slice(0, 16) }));
  out(4, t("view.public.clinics", { count: p.clinics.count }));
  out(4, t("view.public.visits", { count: p.visits.count }));
  for (const s of p.studies) {
    out(4, t("view.public.study", { name: s.name, threshold: s.glucoseThreshold }));
  }
  out(4, t("view.public.consents", { count: p.consents.length }));
  for (const c of p.consents) out(6, t("view.public.pseudonym", { id: c.slice(0, 16) }));
  out(4, t("view.public.answers", { count: p.answers.length }));
  for (const a of p.answers) {
    out(
      6,
      t("view.public.answer", {
        key: a.requestKey.slice(0, 12),
        pseudonym: a.participant.slice(0, 12),
        answer: msg(a.eligible ? "view.yes" : "view.no"),
      }),
    );
  }
  out(2, t("view.public.notIn"));

  rule(t("view.researcher.heading"));
  if (!view.researcher.length) out(2, t("view.researcher.none"));
  for (const r of view.researcher) {
    const key = r.requestKey.slice(0, 12);
    out(
      2,
      r.answer
        ? t("view.researcher.answer", {
            key,
            answer: msg(
              r.answer === "eligible" ? "eligibility.eligible" : "eligibility.notEligible",
            ),
          })
        : t("view.researcher.refused", { key, reason: r.refusal ?? "" }),
    );
  }
  out(2, t("view.researcher.learned1"));
  out(2, t("view.researcher.learned2"));

  rule(t("view.clinic.heading", { name: view.clinic?.name ?? t("view.clinic.noVisit") }));
  if (view.clinic) {
    const { triage: tr, labs: l } = view.clinic.record;
    out(2, t("view.clinic.record", { id: view.clinic.record.patient.syntheticId }));
    out(
      4,
      t("view.clinic.triage", {
        hr: tr.heartRate,
        spo2: tr.oxygen,
        rr: tr.respiratoryRate,
        systolic: tr.systolic,
        diastolic: tr.diastolic,
        temperature: tr.temperatureC,
        bmi: tr.bmi,
      }),
    );
    out(
      4,
      t("view.clinic.labs", {
        glucose: l.glucose,
        hdl: l.hdl,
        ldl: l.ldl,
        hct: l.hematocrit,
        hb: l.hemoglobin,
        creatinine: l.creatinine,
      }),
    );
    out(
      2,
      t("view.clinic.disk", {
        bytes: view.clinic.encryptedBytes,
        preview: view.clinic.encryptedPreview.slice(0, 48),
      }),
    );
  }

  if (view.tamper) {
    rule(t("view.tamper.heading"));
    out(
      2,
      t("view.tamper.real", {
        glucose: view.tamper.original,
        result: msg(view.tamper.originalMatches ? "view.tamper.matches" : "view.tamper.notFound"),
      }),
    );
    out(
      2,
      t("view.tamper.changed", {
        glucose: view.tamper.changed,
        result: msg(view.tamper.matchesLedger ? "view.tamper.unexpected" : "view.tamper.nothing"),
      }),
    );
  }
  console.log("");
}
