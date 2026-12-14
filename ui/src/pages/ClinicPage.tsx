import { useCallback, useEffect, useState } from "react";
import QrCode from "../components/QrCode";
import StepLog from "../components/StepLog";
import {
  api,
  type ClinicIdentity,
  type ClinicKey,
  type ClinicVisit,
  FieldError,
  type FieldSpec,
  type PatientKey,
  type StepReport,
  type VisitFields,
  type VisitInput,
} from "../lib/api";
import { formatNumber, type Key, useT } from "../lib/i18n";
import { hrefOf } from "../lib/router";
import { checkVisit, emptyVisit, type Problem, readValue, warningsOf } from "../lib/visitForm";

const CLINICS: ClinicKey[] = ["hospital", "satellite"];
const PATIENTS: PatientKey[] = ["patient1", "patient2"];

/** The label of each measured field. */
const FIELD_LABEL: Record<string, Key> = {
  heartRate: "field.heartRate",
  oxygen: "field.oxygen",
  respiratoryRate: "field.respiratoryRate",
  systolic: "field.systolic",
  diastolic: "field.diastolic",
  temperatureC: "field.temperature",
  bmi: "field.bmi",
  hematocrit: "field.hematocrit",
  glucose: "field.glucose",
  hdl: "field.hdl",
  ldl: "field.ldl",
  hemoglobin: "field.hemoglobin",
  creatinine: "field.creatinine",
};

const short = (hex: string, n = 10) => (hex.length > n ? `${hex.slice(0, n)}…` : hex);

type Stage = "form" | "review" | "recording" | "done";

/** The clinic records a visit: the full record stays with it, encrypted; a commitment goes on-chain. */
export default function ClinicPage() {
  const { lang, t, tc } = useT();
  const [clinic, setClinic] = useState<ClinicKey>("hospital");
  const [identity, setIdentity] = useState<ClinicIdentity | null>(null);
  const [spec, setSpec] = useState<VisitFields | null>(null);
  const [visits, setVisits] = useState<ClinicVisit[]>([]);
  const [patientRef, setPatientRef] = useState("");
  const [input, setInput] = useState<VisitInput>(emptyVisit);
  const [problems, setProblems] = useState<Record<string, Problem>>({});
  const [stage, setStage] = useState<Stage>("form");
  const [report, setReport] = useState<StepReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [example, setExample] = useState(0);
  const [setUp, setSetUp] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const [status, id, list] = await Promise.all([
        api.status(lang),
        api.clinicIdentity(clinic, lang),
        api.clinicVisits(clinic, lang),
      ]);
      setSetUp(status.setUp);
      setIdentity(id);
      setVisits(list.visits);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [clinic, lang]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    api.visitFields().then(setSpec, (err: unknown) => setError(String(err)));
  }, []);

  const fields = spec?.fields ?? [];
  const num = (value: number) => formatNumber(value, lang);
  const problemText = (field: string, problem: Problem) => {
    const f = fields.find((x) => x.key === field);
    return t(
      `problem.${problem}`,
      f ? { min: num(f.min), max: num(f.max), decimals: f.decimals } : {},
    );
  };

  const setValue = (key: string, value: string) =>
    setInput((v) => ({ ...v, values: { ...v.values, [key]: value } }));
  const setPatient = (key: keyof VisitInput["patient"], value: string) =>
    setInput((v) => ({ ...v, patient: { ...v.patient, [key]: value } }));
  const setNote = (key: keyof VisitInput["notes"], value: string) =>
    setInput((v) => ({ ...v, notes: { ...v.notes, [key]: value } }));

  async function takeCard(patient: PatientKey) {
    try {
      setPatientRef((await api.patientCard(patient, clinic, lang)).patientRef);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function fillExample() {
    try {
      const next = await api.exampleVisit(example);
      setInput({ ...next, visitDate: input.visitDate });
      setExample(example + 1);
      setProblems({});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function review() {
    if (!spec) return;
    const found = checkVisit(input, patientRef, spec.fields, spec.limits);
    setProblems(found);
    if (Object.keys(found).length === 0) setStage("review");
  }

  async function record() {
    setStage("recording");
    setError(null);
    try {
      const result = await api.recordVisit(clinic, patientRef.trim(), input, lang);
      setReport(result.report);
      setStage("done");
      await refresh();
    } catch (err) {
      if (err instanceof FieldError) {
        setProblems({ [err.field]: err.problem as Problem });
        setStage("form");
      } else {
        setError(err instanceof Error ? err.message : String(err));
        setStage("review");
      }
    }
  }

  function another() {
    setInput(emptyVisit());
    setPatientRef("");
    setReport(null);
    setProblems({});
    setStage("form");
  }

  /** A labelled input with its error, linked for screen readers. */
  const field = (
    id: string,
    label: string,
    control: (props: InputProps) => React.ReactNode,
    unit?: string,
  ) => {
    const problem = problems[id];
    return (
      <div className="field" key={id}>
        <label htmlFor={`f-${id}`}>
          {label}
          {unit && <span className="muted"> ({unit})</span>}
        </label>
        {control({
          id: `f-${id}`,
          "aria-invalid": problem ? true : undefined,
          "aria-describedby": problem ? `e-${id}` : undefined,
        })}
        {problem && (
          <span id={`e-${id}`} className="field__error" role="alert">
            {problemText(id, problem)}
          </span>
        )}
      </div>
    );
  };

  const measured = (f: FieldSpec) =>
    field(
      f.key,
      t(FIELD_LABEL[f.key] ?? "field.glucose"),
      (props) => (
        <input
          {...props}
          inputMode="decimal"
          autoComplete="off"
          value={input.values[f.key] ?? ""}
          onChange={(e) => setValue(f.key, e.target.value)}
        />
      ),
      f.unit,
    );

  const warnings = warningsOf(input, fields);
  const busy = stage === "recording";

  return (
    <>
      <h1 className="title">{t("nav.clinic")}</h1>
      <p className="lede">{t("clinic.lede")}</p>

      {error && (
        <p className="status status--error" role="alert">
          {error}
        </p>
      )}

      <fieldset className="patients">
        <legend className="label">{t("clinic.which")}</legend>
        {CLINICS.map((c) => (
          <button
            key={c}
            type="button"
            className="bracketed"
            aria-pressed={clinic === c}
            onClick={() => setClinic(c)}
            disabled={busy}
          >
            {t(`clinic.name.${c}`)}
          </button>
        ))}
      </fieldset>
      {identity && (
        <p className="hint">
          {t("clinic.id")} <code>{short(identity.clinicId, 16)}</code>{" "}
          {identity.registered ? t("clinic.registered") : t("clinic.notRegistered")}
        </p>
      )}
      {identity && (
        <details className="raw">
          <summary className="bracketed">{t("clinic.showId")}</summary>
          <div className="card-box">
            <QrCode value={identity.clinicId} label={t("clinic.qrLabel")} />
            <div>
              <p className="hint">{t("clinic.giveId")}</p>
              <code className="block break">{identity.clinicId}</code>
            </div>
          </div>
        </details>
      )}
      {!setUp && (
        <p className="notice" role="note">
          {t("clinic.setUpFirst")} <a href={hrefOf("admin")}>{t("nav.admin")}</a>,{" "}
          <a href={hrefOf("demo")}>{t("nav.demo")}</a>.
        </p>
      )}

      {(stage === "form" || stage === "review" || stage === "recording") && (
        <section className="section" aria-labelledby="visit-heading">
          <h2 id="visit-heading" className="heading">
            {stage === "form" ? t("clinic.newVisit") : t("clinic.review")}
          </h2>

          {stage === "form" ? (
            <form
              className="visit-form"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                review();
              }}
            >
              <p className="notice" role="note">
                <strong>{t("notice.strong")}</strong> {t("clinic.syntheticOnly")}
              </p>
              <button type="button" className="bracketed" onClick={() => void fillExample()}>
                {t("clinic.example")}
              </button>

              <fieldset className="form-group">
                <legend className="heading-sm">{t("clinic.group.patient")}</legend>
                <p className="hint">{t("clinic.pseudonymHint")}</p>
                {field("patientRef", t("clinic.pseudonym"), (props) => (
                  <input
                    {...props}
                    className="input--wide"
                    autoComplete="off"
                    spellCheck={false}
                    value={patientRef}
                    onChange={(e) => setPatientRef(e.target.value)}
                  />
                ))}
                <p className="hint inline-actions">
                  {t("clinic.useCard")}
                  {PATIENTS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      className="bracketed"
                      onClick={() => void takeCard(p)}
                    >
                      {t(`clinic.card.${p}`)}
                    </button>
                  ))}
                </p>
                <div className="field-grid">
                  {field("localId", t("clinic.localId"), (props) => (
                    <input
                      {...props}
                      autoComplete="off"
                      value={input.patient.localId}
                      onChange={(e) => setPatient("localId", e.target.value)}
                    />
                  ))}
                  {field("age", t("clinic.age"), (props) => (
                    <input
                      {...props}
                      inputMode="numeric"
                      autoComplete="off"
                      value={input.patient.age}
                      onChange={(e) => setPatient("age", e.target.value)}
                    />
                  ))}
                  {field("sex", t("clinic.sex"), (props) => (
                    <select
                      {...props}
                      value={input.patient.sex}
                      onChange={(e) => setPatient("sex", e.target.value)}
                    >
                      <option value="">—</option>
                      <option value="F">{t("clinic.sex.F")}</option>
                      <option value="M">{t("clinic.sex.M")}</option>
                    </select>
                  ))}
                  {field("language", t("clinic.language"), (props) => (
                    <select
                      {...props}
                      value={input.patient.language}
                      onChange={(e) => setPatient("language", e.target.value)}
                    >
                      <option value="">—</option>
                      <option value="ht">{t("clinic.language.ht")}</option>
                      <option value="fr">{t("clinic.language.fr")}</option>
                    </select>
                  ))}
                  {field("visitDate", t("clinic.visitDate"), (props) => (
                    <input
                      {...props}
                      type="date"
                      value={input.visitDate}
                      onChange={(e) => setInput((v) => ({ ...v, visitDate: e.target.value }))}
                    />
                  ))}
                </div>
              </fieldset>

              <fieldset className="form-group">
                <legend className="heading-sm">{t("clinic.group.triage")}</legend>
                <div className="field-grid">
                  {fields.filter((f) => f.group === "triage").map(measured)}
                </div>
              </fieldset>

              <fieldset className="form-group">
                <legend className="heading-sm">{t("clinic.group.labs")}</legend>
                <div className="field-grid">
                  {fields.filter((f) => f.group === "labs").map(measured)}
                </div>
              </fieldset>

              <fieldset className="form-group">
                <legend className="heading-sm">{t("clinic.group.doctor")}</legend>
                {field("ecg", t("clinic.ecg"), (props) => (
                  <textarea
                    {...props}
                    rows={2}
                    value={input.notes.ecg}
                    onChange={(e) => setNote("ecg", e.target.value)}
                  />
                ))}
                {field("otoscope", t("clinic.otoscope"), (props) => (
                  <textarea
                    {...props}
                    rows={2}
                    value={input.notes.otoscope}
                    onChange={(e) => setNote("otoscope", e.target.value)}
                  />
                ))}
              </fieldset>

              {Object.keys(problems).length > 0 && (
                <p className="status status--error" role="alert">
                  {tc("clinic.fix", Object.keys(problems).length)}
                </p>
              )}
              <button type="submit" className="bracketed" disabled={!spec || !setUp}>
                {t("clinic.toReview")}
              </button>
            </form>
          ) : (
            <div className="review">
              <dl className="kv kv--grid">
                <div>
                  <dt>{t("clinic.pseudonym")}</dt>
                  <dd>
                    <code>{short(patientRef.trim(), 16)}</code>
                  </dd>
                </div>
                <div>
                  <dt>{t("clinic.localId")}</dt>
                  <dd>{input.patient.localId}</dd>
                </div>
                <div>
                  <dt>{t("clinic.visitDate")}</dt>
                  <dd>{input.visitDate}</dd>
                </div>
                {fields.map((f) => {
                  const r = readValue(input.values[f.key] ?? "", f);
                  return (
                    <div key={f.key}>
                      <dt>{t(FIELD_LABEL[f.key] ?? "field.glucose")}</dt>
                      <dd>
                        {r.value === null ? "—" : num(r.value)} {f.unit}
                      </dd>
                    </div>
                  );
                })}
              </dl>
              {warnings.length > 0 && (
                <ul className="warnings" aria-label={t("clinic.warnings")}>
                  {warnings.map((w) => (
                    <li key={`${w.field}-${w.kind}`}>
                      {w.kind === "diastolic"
                        ? t("warn.diastolic")
                        : t("warn.unusual", {
                            field: t(FIELD_LABEL[w.field] ?? "field.glucose"),
                            min: num(w.spec?.warnMin ?? 0),
                            max: num(w.spec?.warnMax ?? 0),
                            unit: w.spec?.unit ?? "",
                          })}
                    </li>
                  ))}
                </ul>
              )}
              <p className="notice" role="note">
                <strong>{t("clinic.public.strong")}</strong> {t("clinic.public.text")}
              </p>
              <p>
                <button
                  type="button"
                  className="bracketed"
                  onClick={() => setStage("form")}
                  disabled={busy}
                >
                  {t("clinic.back")}
                </button>{" "}
                <button
                  type="button"
                  className={`bracketed${busy ? " is-disabled" : ""}`}
                  aria-disabled={busy}
                  onClick={() => !busy && void record()}
                >
                  {t("clinic.record")}
                </button>
                {busy && (
                  <span className="muted" role="status">
                    {" "}
                    {t("running.real")}
                  </span>
                )}
              </p>
            </div>
          )}
        </section>
      )}

      {stage === "done" && report && (
        <section className="section" aria-labelledby="recorded-heading">
          <h2 id="recorded-heading" className="heading">
            {t("clinic.recorded")}
          </h2>
          <StepLog reports={[report]} label={t("clinic.recorded")} />
          <p>
            <button type="button" className="bracketed" onClick={another}>
              {t("clinic.another")}
            </button>
          </p>
        </section>
      )}

      <section className="section" aria-labelledby="visits-heading">
        <h2 id="visits-heading" className="heading">
          {t("clinic.visits")}
        </h2>
        {visits.length === 0 ? (
          <p className="muted">{t("clinic.noVisits")}</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{t("clinic.visitDate")}</th>
                  <th scope="col">{t("clinic.localId")}</th>
                  <th scope="col">{t("clinic.patient")}</th>
                  <th scope="col">{t("field.glucose")}</th>
                  <th scope="col">{t("field.bloodPressure")}</th>
                  <th scope="col">{t("clinic.commitment")}</th>
                  <th scope="col">{t("clinic.onLedger")}</th>
                </tr>
              </thead>
              <tbody>
                {visits.map((v) => (
                  <tr key={v.id}>
                    <td>{v.visitDate}</td>
                    <td>{v.localId}</td>
                    <td>{v.patient ?? <code>{short(v.patientRef)}</code>}</td>
                    <td>{num(v.glucose)} mg/dL</td>
                    <td>
                      {num(v.systolic)}/{num(v.diastolic)}
                    </td>
                    <td>
                      <code>{short(v.commitment)}</code>
                    </td>
                    <td>{v.onLedger ? t("clinic.yes") : t("clinic.no")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

type InputProps = {
  id: string;
  "aria-invalid": true | undefined;
  "aria-describedby": string | undefined;
};
