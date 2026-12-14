import { useCallback, useEffect, useState } from "react";
import AttackerView from "../components/AttackerView";
import StepLog from "../components/StepLog";
import { api, type PatientKey, type Status, type View } from "../lib/api";
import { type Key, useT } from "../lib/i18n";

type StepDef = {
  path: string;
  label: Key;
  /** Why the button can't be pressed yet, or null when it can. */
  blocked: (s: Status, patient: PatientKey) => Key | null;
};

const hasVisit = (s: Status, p: PatientKey) => s.patients.find((x) => x.key === p)?.hasVisit;

const STEPS: StepDef[] = [
  {
    path: "setup",
    label: "step.setup",
    blocked: (s) => (s.setUp ? "blocked.done" : null),
  },
  {
    path: "record-visit",
    label: "step.visit",
    blocked: (s, p) =>
      !s.setUp ? "blocked.setUpFirst" : hasVisit(s, p) ? "blocked.recorded" : null,
  },
  {
    path: "consent-grant",
    label: "step.consent",
    blocked: (s, p) => (!hasVisit(s, p) ? "blocked.recordFirst" : null),
  },
  {
    path: "check-eligibility",
    label: "step.ask",
    blocked: (s, p) => (!hasVisit(s, p) ? "blocked.recordFirst" : null),
  },
  {
    path: "consent-revoke",
    label: "step.withdraw",
    blocked: (s, p) => (!hasVisit(s, p) ? "blocked.recordFirst" : null),
  },
];

/**
 * The guided demo: every party's step in order, on one page, with fixed synthetic visits. The
 * presentation flow; each party also has its own page.
 */
export default function DemoPage() {
  const { lang, t } = useT();
  const [status, setStatus] = useState<Status | null>(null);
  const [patient, setPatient] = useState<PatientKey>("patient1");
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The path of the step being run, while it runs. */
  const [running, setRunning] = useState<string | null>(null);

  // Asks again whenever the language changes, so the steps already run are shown in it too.
  const refresh = useCallback(async () => {
    try {
      const next = await api.status(lang);
      setStatus(next);
      if (next.setUp) setView(await api.view(patient, lang));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [patient, lang]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // While the backend starts (wallet sync) or a step runs, check again every two seconds.
  const waiting = !status || status.starting !== null || status.busy !== null || running !== null;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void refresh(), 2000);
    return () => clearInterval(timer);
  }, [waiting, refresh]);

  async function run(step: StepDef) {
    setRunning(step.path);
    setError(null);
    try {
      await api.step(step.path, patient, lang);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(null);
      await refresh();
    }
  }

  const real = status && status.network !== "simulator";

  return (
    <>
      <h1 className="title">{t("title")}</h1> <p className="lede">{t("lede")}</p>
      <p className="notice" role="note">
        <strong>{t("notice.strong")}</strong> {t("notice.text")}{" "}
        {status && (
          <>
            {t("notice.network")} <code>{status.network}</code>{" "}
            {real ? t("notice.real") : t("notice.simulated")}
            {status.contractAddress && (
              <>
                , {t("notice.contract")} <code>{status.contractAddress.slice(0, 16)}…</code>
              </>
            )}
            .
          </>
        )}
      </p>
      {status?.starting && (
        <p className="status" role="status">
          {t("status.backend", { message: status.starting })}
        </p>
      )}
      {error && (
        <p className="status status--error" role="alert">
          {error}
        </p>
      )}
      <section aria-labelledby="demo-heading" className="section">
        <h2 id="demo-heading" className="heading">
          {t("demo.heading")}
        </h2>

        <fieldset className="patients">
          <legend className="label">{t("demo.patient")}</legend>
          {status?.patients.map((p) => (
            <button
              key={p.key}
              type="button"
              className="bracketed"
              aria-pressed={patient === p.key}
              onClick={() => setPatient(p.key)}
            >
              {p.label}
              {p.glucose !== null && (
                <span className="muted">&nbsp;· {t("demo.glucose", { value: p.glucose })}</span>
              )}
            </button>
          ))}
        </fieldset>
        <p className="hint">
          {t("demo.study")} <strong>{status?.study.name}</strong>,{" "}
          {t("demo.rule", { threshold: status?.study.glucoseThreshold ?? "" })}
        </p>

        <ol className="steps">
          {STEPS.map((step) => {
            const reason = status ? step.blocked(status, patient) : null;
            const busy = Boolean(!status || status.busy || running || status.starting);
            const disabled = reason !== null || busy;
            return (
              <li key={step.path}>
                <button
                  type="button"
                  className={`bracketed${disabled ? " is-disabled" : ""}`}
                  aria-disabled={disabled}
                  onClick={() => !disabled && void run(step)}
                >
                  {t(step.label)}
                </button>
                {reason && <span className="muted"> {t(reason)}</span>}
                {running === step.path && (
                  <span className="muted" role="status">
                    {" "}
                    {real ? t("running.real") : t("running.simulated")}
                  </span>
                )}
              </li>
            );
          })}
        </ol>

        <StepLog reports={(status?.history ?? []).slice(-1)} label={t("log.latest")} />
      </section>
      <section aria-labelledby="view-heading" className="section">
        <h2 id="view-heading" className="heading">
          {t("view.heading")}
        </h2>
        <p className="lede lede--tight">{t("view.lede")}</p>
        {view ? <AttackerView view={view} /> : <p className="muted">{t("view.setUpFirst")}</p>}
      </section>
      {(status?.history.length ?? 0) > 1 && (
        <section aria-labelledby="history-heading" className="section">
          <details className="history">
            <summary className="bracketed">
              <h2 id="history-heading" className="history__heading">
                {t("log.allCount", { count: status?.history.length ?? 0 })}
              </h2>
            </summary>
            <StepLog reports={status?.history ?? []} label={t("log.all")} />
          </details>
        </section>
      )}
    </>
  );
}
