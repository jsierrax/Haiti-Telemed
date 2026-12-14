import { useCallback, useEffect, useState } from "react";
import QrCode from "../components/QrCode";
import StepLog from "../components/StepLog";
import {
  api,
  type ClinicKey,
  type Consent,
  FieldError,
  type PatientKey,
  type PatientVisit,
  type StepReport,
} from "../lib/api";
import { capitalize, formatNumber, useT } from "../lib/i18n";
import { parseRequestCode, studyNameOf } from "../lib/requestCode";

const PATIENTS: PatientKey[] = ["patient1", "patient2"];
const CLINICS: ClinicKey[] = ["hospital", "satellite"];

/**
 * The patient keeps control: their card, their visits, their consents, and their answers to
 * researchers. One task per section, large buttons, plain words.
 */
export default function PatientPage() {
  const { lang, t } = useT();
  const num = (value: number) => formatNumber(value, lang);
  const [patient, setPatient] = useState<PatientKey>("patient1");
  const [card, setCard] = useState<string | null>(null);
  // Each clinic sees a different pseudonym: the card is for one clinic.
  const [cardClinic, setCardClinic] = useState<ClinicKey>("hospital");
  const [visits, setVisits] = useState<PatientVisit[]>([]);
  const [consents, setConsents] = useState<Consent[] | null>(null);
  const [code, setCode] = useState("");
  const [visitId, setVisitId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [report, setReport] = useState<StepReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [c, v] = await Promise.all([
        api.patientCard(patient, cardClinic, lang),
        api.patientVisits(patient, lang),
      ]);
      setCard(c.patientRef);
      setVisits(v.visits);
      setVisitId((current) =>
        current && v.visits.some((x) => x.id === current) ? current : (v.visits.at(-1)?.id ?? null),
      );
      try {
        setConsents((await api.patientConsents(patient, lang)).consents);
      } catch {
        setConsents(null); // the demo isn't set up yet: no study to consent to
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [patient, cardClinic, lang]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function choose(p: PatientKey) {
    setPatient(p);
    setReport(null);
    setCode("");
    setVisitId(null);
  }

  async function act(label: string, run: () => Promise<StepReport>) {
    setBusy(label);
    setError(null);
    try {
      setReport(await run());
      await refresh();
    } catch (err) {
      setError(
        err instanceof FieldError ? t(`problem.${err.problem}` as "problem.invalid") : String(err),
      );
    } finally {
      setBusy(null);
    }
  }

  async function copyCard() {
    if (!card) return;
    try {
      await navigator.clipboard.writeText(card);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const request = parseRequestCode(code);
  const asked = request ? consents?.find((c) => c.id === request.study) : undefined;
  const askedName = request ? (asked?.label ?? studyNameOf(request.study)) : "";

  return (
    <>
      <h1 className="title">{t("nav.patient")}</h1>
      <p className="lede">{t("patient.lede")}</p>

      {error && (
        <p className="status status--error" role="alert">
          {error}
        </p>
      )}

      <fieldset className="patients">
        <legend className="label">{t("patient.who")}</legend>
        {PATIENTS.map((p) => (
          <button
            key={p}
            type="button"
            className="bracketed"
            aria-pressed={patient === p}
            onClick={() => choose(p)}
            disabled={busy !== null}
          >
            {t(`clinic.card.${p}`)}
          </button>
        ))}
      </fieldset>

      <section className="section" aria-labelledby="card-heading">
        <h2 id="card-heading" className="heading">
          {t("patient.card")}
        </h2>
        <p className="lede lede--tight">{t("patient.cardText")}</p>
        <fieldset className="patients">
          <legend className="label">{t("patient.cardFor")}</legend>
          {CLINICS.map((c) => (
            <button
              key={c}
              type="button"
              className="bracketed"
              aria-pressed={cardClinic === c}
              onClick={() => {
                setCopied(false);
                setCardClinic(c);
              }}
              disabled={busy !== null}
            >
              {t(`clinic.name.${c}`)}
            </button>
          ))}
        </fieldset>
        {card && (
          <div className="card-box">
            <QrCode value={card} label={t("patient.qrLabel")} />
            <div>
              <p className="muted">{t("patient.pseudonym")}</p>
              <code className="block break">{card}</code>
              <p>
                <button type="button" className="bracketed" onClick={() => void copyCard()}>
                  {t("patient.copy")}
                </button>
                {copied && (
                  <span className="muted" role="status">
                    {" "}
                    {t("patient.copied")}
                  </span>
                )}
              </p>
            </div>
          </div>
        )}
      </section>

      <section className="section" aria-labelledby="visits-heading">
        <h2 id="visits-heading" className="heading">
          {t("patient.visits")}
        </h2>
        {visits.length === 0 ? (
          <p className="muted">{t("patient.noVisits")}</p>
        ) : (
          <ul className="cards">
            {visits.map(({ id, clinic, visit }) => (
              <li key={id} className="panel">
                <h3 className="panel__title">
                  {t("patient.visitOn", { date: visit.visitDate, clinic })}
                </h3>
                <dl className="kv kv--grid">
                  <div className="is-key">
                    <dt>{t("field.glucose")}</dt>
                    <dd>{num(visit.labs.glucose ?? 0)} mg/dL</dd>
                  </div>
                  <div>
                    <dt>{t("field.bloodPressure")}</dt>
                    <dd>
                      {num(visit.triage.systolic ?? 0)}/{num(visit.triage.diastolic ?? 0)} mmHg
                    </dd>
                  </div>
                  <div>
                    <dt>{t("field.heartRate")}</dt>
                    <dd>{num(visit.triage.heartRate ?? 0)} bpm</dd>
                  </div>
                  <div>
                    <dt>{t("field.temperature")}</dt>
                    <dd>{num(visit.triage.temperatureC ?? 0)} °C</dd>
                  </div>
                  <div>
                    <dt>{t("field.hemoglobin")}</dt>
                    <dd>{num(visit.labs.hemoglobin ?? 0)} g/dL</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="section" aria-labelledby="consents-heading">
        <h2 id="consents-heading" className="heading">
          {t("patient.consents")}
        </h2>
        {consents === null ? (
          <p className="muted">{t("view.setUpFirst")}</p>
        ) : (
          <ul className="cards">
            {consents.map((c) => (
              <li key={c.id} className="panel">
                <h3 className="panel__title">{capitalize(c.label)}</h3>
                <p className="panel__lede">
                  {t("patient.rule", { threshold: c.glucoseThreshold })}
                </p>
                <p>
                  <strong>{c.active ? t("patient.given") : t("patient.notGiven")}</strong>
                </p>
                <p className="hint">
                  {c.active ? t("patient.withdrawText") : t("patient.giveText")}
                </p>
                <button
                  type="button"
                  className={`bracketed${busy ? " is-disabled" : ""}`}
                  aria-disabled={busy !== null}
                  onClick={() =>
                    !busy && void act(c.id, () => api.setConsent(patient, c.id, !c.active, lang))
                  }
                >
                  {c.active ? t("patient.withdraw") : t("patient.give")}
                </button>
                {busy === c.id && (
                  <span className="muted" role="status">
                    {" "}
                    {t("running.real")}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="section" aria-labelledby="answer-heading">
        <h2 id="answer-heading" className="heading">
          {t("patient.answer")}
        </h2>
        <p className="lede lede--tight">{t("patient.answerText")}</p>
        <div className="field">
          <label htmlFor="request-code">{t("patient.code")}</label>
          <textarea
            id="request-code"
            rows={2}
            spellCheck={false}
            value={code}
            aria-invalid={code.trim() !== "" && !request ? true : undefined}
            aria-describedby={code.trim() !== "" && !request ? "request-code-error" : undefined}
            onChange={(e) => {
              setCode(e.target.value);
              setReport(null);
            }}
          />
          {code.trim() !== "" && !request && (
            <span id="request-code-error" className="field__error" role="alert">
              {t("patient.badCode")}
            </span>
          )}
        </div>
        {request && (
          <div className="panel panel--wide">
            <p>
              {t("patient.asks")} <strong>{askedName}</strong>
              {asked && <> ({t("patient.rule", { threshold: asked.glucoseThreshold })})</>}
            </p>
            <p className="notice" role="note">
              <strong>{t("patient.shared.strong")}</strong> {t("patient.shared.text")}
            </p>
            {asked && !asked.active && <p className="status">{t("patient.needConsent")}</p>}
            {visits.length > 1 && (
              <fieldset className="choices">
                <legend className="label">{t("patient.whichVisit")}</legend>
                {visits.map((v) => (
                  <label key={v.id} className="choice">
                    <input
                      type="radio"
                      name="visit"
                      value={v.id}
                      checked={visitId === v.id}
                      onChange={() => setVisitId(v.id)}
                    />{" "}
                    {t("patient.visitOn", { date: v.visit.visitDate, clinic: v.clinic })}
                  </label>
                ))}
              </fieldset>
            )}
            <button
              type="button"
              className={`bracketed${busy ? " is-disabled" : ""}`}
              aria-disabled={busy !== null}
              onClick={() =>
                !busy && void act("answer", () => api.answerRequest(patient, code, visitId, lang))
              }
            >
              {t("patient.answerButton")}
            </button>
            {busy === "answer" && (
              <span className="muted" role="status">
                {" "}
                {t("running.real")}
              </span>
            )}
          </div>
        )}
      </section>

      {report && (
        <section className="section" aria-labelledby="result-heading">
          <h2 id="result-heading" className="heading">
            {t("patient.result")}
          </h2>
          <StepLog reports={[report]} label={t("patient.result")} />
        </section>
      )}
    </>
  );
}
