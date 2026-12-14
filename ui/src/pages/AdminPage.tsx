import { useCallback, useEffect, useState } from "react";
import StepLog from "../components/StepLog";
import { api, FieldError, type StepReport, type Study } from "../lib/api";
import { capitalize, type Key, useT } from "../lib/i18n";
import type { Problem } from "../lib/visitForm";

const short = (hex: string, n = 16) => (hex.length > n ? `${hex.slice(0, n)}…` : hex);

type Clinic = { id: string; name: string; at: string; onLedger: boolean };

/** HRDF registers clinics and opens studies. */
export default function AdminPage() {
  const { lang, t } = useT();
  const [setUp, setSetUp] = useState<boolean | null>(null);
  const [clinics, setClinics] = useState<Clinic[]>([]);
  const [studies, setStudies] = useState<Study[]>([]);
  const [clinicId, setClinicId] = useState("");
  const [clinicName, setClinicName] = useState("");
  const [studyName, setStudyName] = useState("");
  const [threshold, setThreshold] = useState("");
  const [problems, setProblems] = useState<Record<string, Problem>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [report, setReport] = useState<StepReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const status = await api.status(lang);
      setSetUp(status.setUp);
      setClinics((await api.adminClinics(lang)).clinics);
      if (status.setUp) setStudies((await api.researcherStudies(lang)).studies);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [lang]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function act(label: string, run: () => Promise<StepReport>, after?: () => void) {
    setBusy(label);
    setError(null);
    setProblems({});
    try {
      const result = await run();
      setReport(result);
      if (result.ok) after?.();
      await refresh();
    } catch (err) {
      if (err instanceof FieldError) setProblems({ [err.field]: err.problem as Problem });
      else setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  function registerClinic() {
    const found: Record<string, Problem> = {};
    if (!/^[0-9a-fA-F]{64}$/.test(clinicId.trim())) {
      found.clinicId = clinicId.trim() ? "invalid" : "required";
    }
    if (!clinicName.trim()) found.clinicName = "required";
    setProblems(found);
    if (Object.keys(found).length) return;
    void act(
      "clinic",
      () => api.registerClinic(clinicId.trim(), clinicName.trim(), lang),
      () => {
        setClinicId("");
        setClinicName("");
      },
    );
  }

  function openStudy() {
    const found: Record<string, Problem> = {};
    const bytes = new TextEncoder().encode(studyName.trim()).length;
    if (bytes === 0) found.studyName = "required";
    else if (bytes > 32) found.studyName = "tooLong";
    const value = Number(threshold);
    if (threshold.trim() === "") found.glucoseThreshold = "required";
    else if (!/^\d+$/.test(threshold.trim()) || value < 1 || value > 65535) {
      found.glucoseThreshold = "outOfRange";
    }
    setProblems(found);
    if (Object.keys(found).length) return;
    void act(
      "study",
      () => api.openStudy(studyName.trim(), value, lang),
      () => {
        setStudyName("");
        setThreshold("");
      },
    );
  }

  /** An input with its label, its error and its hint, linked for screen readers. */
  const input = (
    id: string,
    label: Key,
    value: string,
    set: (v: string) => void,
    options: { hint?: Key; wide?: boolean; numeric?: boolean } = {},
  ) => {
    const problem = problems[id];
    const describedBy = [problem && `e-${id}`, options.hint && `h-${id}`].filter(Boolean).join(" ");
    return (
      <div className="field">
        <label htmlFor={`a-${id}`}>{t(label)}</label>
        <input
          id={`a-${id}`}
          className={options.wide ? "input--wide" : undefined}
          inputMode={options.numeric ? "numeric" : undefined}
          autoComplete="off"
          spellCheck={false}
          value={value}
          aria-invalid={problem ? true : undefined}
          aria-describedby={describedBy || undefined}
          onChange={(e) => set(e.target.value)}
        />
        {options.hint && (
          <span id={`h-${id}`} className="hint">
            {t(options.hint)}
          </span>
        )}
        {problem && (
          <span id={`e-${id}`} className="field__error" role="alert">
            {problem === "outOfRange"
              ? t("problem.outOfRange", { min: 1, max: 65535 })
              : t(`problem.${problem}`)}
          </span>
        )}
      </div>
    );
  };

  const waiting = (label: string) =>
    busy === label && (
      <span className="muted" role="status">
        {" "}
        {t("running.real")}
      </span>
    );

  return (
    <>
      <h1 className="title">{t("nav.admin")}</h1>
      <p className="lede">{t("admin.lede")}</p>
      {error && (
        <p className="status status--error" role="alert">
          {error}
        </p>
      )}

      {setUp === false && (
        <section className="section" aria-labelledby="setup-heading">
          <h2 id="setup-heading" className="heading">
            {t("admin.setup")}
          </h2>
          <p className="lede lede--tight">{t("admin.setupText")}</p>
          <button
            type="button"
            className={`bracketed${busy ? " is-disabled" : ""}`}
            aria-disabled={busy !== null}
            onClick={() => !busy && void act("setup", () => api.setup(lang))}
          >
            {t("admin.setup")}
          </button>
          {waiting("setup")}
        </section>
      )}

      {report && (
        <div className="section">
          <StepLog reports={[report]} label={t("log.latest")} />
        </div>
      )}

      {setUp && (
        <>
          <section className="section" aria-labelledby="clinics-heading">
            <h2 id="clinics-heading" className="heading">
              {t("admin.clinics")}
            </h2>
            <p className="lede lede--tight">{t("admin.clinicsText")}</p>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">{t("admin.name")}</th>
                    <th scope="col">{t("admin.clinicId")}</th>
                    <th scope="col">{t("admin.onLedger")}</th>
                  </tr>
                </thead>
                <tbody>
                  {clinics.map((c) => (
                    <tr key={c.id}>
                      <td>{c.name}</td>
                      <td>
                        <code>{short(c.id)}</code>
                      </td>
                      <td>{c.onLedger ? t("clinic.yes") : t("clinic.no")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <form
              className="form-group admin-form"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                registerClinic();
              }}
            >
              <h3 className="heading-sm">{t("admin.registerClinic")}</h3>
              {input("clinicName", "admin.name", clinicName, setClinicName)}
              {input("clinicId", "admin.clinicId", clinicId, setClinicId, {
                hint: "admin.clinicIdHint",
                wide: true,
              })}
              <p className="notice" role="note">
                <strong>{t("admin.publicClinic.strong")}</strong> {t("admin.publicClinic.text")}
              </p>
              <p>
                <button type="submit" className="bracketed" disabled={busy !== null}>
                  {t("admin.register")}
                </button>
                {waiting("clinic")}
              </p>
            </form>
          </section>

          <section className="section" aria-labelledby="studies-heading">
            <h2 id="studies-heading" className="heading">
              {t("admin.studies")}
            </h2>
            <ul className="cards">
              {studies.map((s) => (
                <li key={s.id} className="panel">
                  <h3 className="panel__title">{capitalize(s.label)}</h3>
                  <p className="panel__lede">
                    {t("patient.rule", { threshold: s.glucoseThreshold })}
                  </p>
                </li>
              ))}
            </ul>

            <form
              className="form-group admin-form"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                openStudy();
              }}
            >
              <h3 className="heading-sm">{t("admin.openStudy")}</h3>
              {input("studyName", "admin.studyName", studyName, setStudyName, {
                hint: "admin.studyNameHint",
              })}
              {input("glucoseThreshold", "admin.threshold", threshold, setThreshold, {
                numeric: true,
              })}
              <p className="notice" role="note">
                <strong>{t("admin.publicStudy.strong")}</strong> {t("admin.publicStudy.text")}
              </p>
              <p>
                <button type="submit" className="bracketed" disabled={busy !== null}>
                  {t("admin.open")}
                </button>
                {waiting("study")}
              </p>
            </form>
          </section>
        </>
      )}
    </>
  );
}
