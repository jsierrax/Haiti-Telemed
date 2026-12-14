import { useCallback, useEffect, useState } from "react";
import AttackerView from "../components/AttackerView";
import { api, type PatientKey, type Status, type View } from "../lib/api";
import { useT } from "../lib/i18n";

/** What anyone reading the ledger sees, next to what the researcher and the clinic know. */
export default function PublicPage() {
  const { lang, t } = useT();
  const [status, setStatus] = useState<Status | null>(null);
  const [patient, setPatient] = useState<PatientKey>("patient1");
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await api.status(lang);
      setStatus(next);
      setView(next.setUp ? await api.view(patient, lang) : null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [patient, lang]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <>
      <h1 className="title">{t("view.heading")}</h1>
      <p className="lede">{t("view.lede")}</p>
      {error && (
        <p className="status status--error" role="alert">
          {error}
        </p>
      )}
      {status && (
        <fieldset className="patients">
          <legend className="label">{t("demo.patient")}</legend>
          {status.patients.map((p) => (
            <button
              key={p.key}
              type="button"
              className="bracketed"
              aria-pressed={patient === p.key}
              onClick={() => setPatient(p.key)}
            >
              {p.label}
            </button>
          ))}
        </fieldset>
      )}
      <div className="section">
        {view ? <AttackerView view={view} /> : <p className="muted">{t("view.setUpFirst")}</p>}
      </div>
    </>
  );
}
