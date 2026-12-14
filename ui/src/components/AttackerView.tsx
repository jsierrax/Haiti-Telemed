import type { View } from "../lib/api";
import { formatNumber, type Key, useT } from "../lib/i18n";

const clip = (hex: string, n = 16) => (hex.length > n ? `${hex.slice(0, n)}…` : hex);

/** Triage fields: label, value from the record, unit. Blood pressure joins two values. */
const TRIAGE: [Key, (t: Record<string, number>) => number | [number, number], string][] = [
  ["field.heartRate", (t) => t.heartRate ?? 0, "bpm"],
  ["field.oxygen", (t) => t.oxygen ?? 0, "%"],
  ["field.respiratoryRate", (t) => t.respiratoryRate ?? 0, "/min"],
  ["field.bloodPressure", (t) => [t.systolic ?? 0, t.diastolic ?? 0], "mmHg"],
  ["field.temperature", (t) => t.temperatureC ?? 0, "°C"],
  ["field.bmi", (t) => t.bmi ?? 0, ""],
];

const LABS: [string, Key, string][] = [
  ["glucose", "field.glucose", "mg/dL"],
  ["hematocrit", "field.hematocrit", "%"],
  ["hemoglobin", "field.hemoglobin", "g/dL"],
  ["hdl", "field.hdl", "mg/dL"],
  ["ldl", "field.ldl", "mg/dL"],
  ["creatinine", "field.creatinine", "mg/dL"],
];

/** Three columns: anyone reading the ledger, the researcher, the clinic. */
export default function AttackerView({ view }: { view: View }) {
  const { lang, t, tc } = useT();
  const num = (value: number) => formatNumber(value, lang);
  const p = view.public;
  return (
    <>
      <div className="columns">
        <section className="panel" aria-labelledby="col-public">
          <h3 id="col-public" className="panel__title">
            {t("view.public.title")}
          </h3>
          <p className="panel__lede">{t("view.public.lede", { bytes: p.bytes })}</p>
          <dl className="kv">
            <div>
              <dt>{t("view.public.admin")}</dt>
              <dd>
                <code>{clip(p.admin)}</code> {t("view.public.adminHash")}
              </dd>
            </div>
            <div>
              <dt>{t("view.public.clinics")}</dt>
              <dd>{tc("view.public.clinicsText", p.clinics.count)}</dd>
            </div>
            <div>
              <dt>{t("view.public.visits")}</dt>
              <dd>{tc("view.public.visitsText", p.visits.count)}</dd>
            </div>
            {p.studies.map((s) => (
              <div key={s.id}>
                <dt>{t("view.public.study")}</dt>
                {/* The study's name exactly as it is stored on the ledger, untranslated. */}
                <dd>
                  {t("view.public.studyText", { name: s.name, threshold: s.glucoseThreshold })}
                </dd>
              </div>
            ))}
            <div>
              <dt>{t("view.public.consents")}</dt>
              <dd>
                {p.consents.length === 0
                  ? t("view.public.noConsents")
                  : p.consents.map((c) => (
                      <code key={c} className="block">
                        {t("view.public.pseudonym", { id: clip(c) })}
                      </code>
                    ))}
              </dd>
            </div>
            <div>
              <dt>{t("view.public.answers")}</dt>
              <dd>
                {p.answers.length === 0
                  ? t("view.public.noAnswers")
                  : p.answers.map((a) => (
                      <code key={a.requestKey} className="block">
                        {clip(a.participant, 10)} →{" "}
                        {a.eligible ? t("view.public.yes") : t("view.public.no")}
                      </code>
                    ))}
              </dd>
            </div>
          </dl>
          <p className="panel__foot">{t("view.public.notIn")}</p>
          <details className="raw">
            <summary className="bracketed">{t("view.public.raw")}</summary>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling box must be reachable by keyboard */}
            <pre tabIndex={0}>
              <code>{p.rawStateHex.replace(/(.{64})/g, "$1\n")}</code>
            </pre>
          </details>
        </section>

        <section className="panel" aria-labelledby="col-researcher">
          <h3 id="col-researcher" className="panel__title">
            {t("view.researcher.title")}
          </h3>
          <p className="panel__lede">{t("view.researcher.for", { patient: view.patientRef })}</p>
          {view.researcher.length === 0 ? (
            <p className="muted">{t("view.researcher.none")}</p>
          ) : (
            <ul className="answers">
              {view.researcher.map((r) => (
                <li key={r.requestKey}>
                  {r.answer ? (
                    <span className={`answer answer--${r.answer === "eligible" ? "yes" : "no"}`}>
                      {r.answer === "eligible" ? t("view.researcher.yes") : t("view.researcher.no")}
                    </span>
                  ) : (
                    <span className="answer answer--none">
                      {t("view.researcher.refused", { reason: r.refusal ?? "" })}
                    </span>
                  )}
                  <span className="muted block">
                    {t("view.researcher.request", { key: clip(r.requestKey, 12) })}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="panel__foot">{t("view.researcher.foot")}</p>
        </section>

        <section className="panel" aria-labelledby="col-clinic">
          <h3 id="col-clinic" className="panel__title">
            {view.clinic
              ? t("view.clinic.titleNamed", { name: view.clinic.name })
              : t("view.clinic.title")}
          </h3>
          {view.clinic ? (
            <>
              <p className="panel__lede">
                {t("view.clinic.record", { id: view.clinic.record.patient.syntheticId })}
              </p>
              <dl className="kv kv--grid">
                {TRIAGE.map(([label, pick, unit]) => {
                  const value = pick(view.clinic?.record.triage ?? {});
                  return (
                    <div key={label}>
                      <dt>{t(label)}</dt>
                      <dd>
                        {Array.isArray(value) ? value.map(num).join("/") : num(value)}
                        {unit && ` ${unit}`}
                      </dd>
                    </div>
                  );
                })}
                {LABS.map(([key, label, unit]) => (
                  <div key={key} className={key === "glucose" ? "is-key" : undefined}>
                    <dt>{t(label)}</dt>
                    <dd>
                      {num(view.clinic?.record.labs[key] ?? 0)} {unit}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="panel__foot">
                {t("view.clinic.disk", { bytes: view.clinic.encryptedBytes })}{" "}
                <code>{clip(view.clinic.encryptedPreview, 24)}</code>
              </p>
            </>
          ) : (
            <p className="muted">{t("view.clinic.noVisit")}</p>
          )}
        </section>
      </div>

      {view.tamper && (
        <section className="panel panel--wide" aria-labelledby="tamper">
          <h3 id="tamper" className="panel__title">
            {t("view.tamper.title")}
          </h3>
          <ul className="answers">
            <li>
              {t("view.tamper.real", { value: view.tamper.original })}{" "}
              <strong>
                {view.tamper.originalMatches ? t("view.tamper.matches") : t("view.tamper.notFound")}
              </strong>
            </li>
            <li>
              {t("view.tamper.changed", { value: view.tamper.changed })}{" "}
              <strong>
                {view.tamper.matchesLedger ? t("view.tamper.unexpected") : t("view.tamper.nothing")}
              </strong>
            </li>
          </ul>
        </section>
      )}
    </>
  );
}
