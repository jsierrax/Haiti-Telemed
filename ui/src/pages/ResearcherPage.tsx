import { useCallback, useEffect, useState } from "react";
import QrCode from "../components/QrCode";
import { api, type ResearchRequest, type Study } from "../lib/api";
import { capitalize, useT } from "../lib/i18n";

const short = (hex: string, n = 10) => (hex.length > n ? `${hex.slice(0, n)}…` : hex);

/**
 * The researcher asks and reads answers it can check itself. There is no field for a patient's
 * name, ID or values anywhere on this page: the researcher has no way to see them.
 */
export default function ResearcherPage() {
  const { lang, t } = useT();
  const [studies, setStudies] = useState<Study[] | null>(null);
  const [consents, setConsents] = useState(0);
  const [study, setStudy] = useState<string | null>(null);
  const [requests, setRequests] = useState<ResearchRequest[]>([]);
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const s = await api.researcherStudies(lang);
      setStudies(s.studies);
      setConsents(s.activeConsents);
      setStudy((current) => current ?? s.studies[0]?.id ?? null);
      setRequests((await api.researcherRequests()).requests);
      setError(null);
    } catch {
      setStudies(null); // the demo isn't set up yet
    }
  }, [lang]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function create() {
    if (!study) return;
    try {
      setCreated((await api.createRequest(study)).code);
      setCopied(false);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function copy() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const labelOf = (id: string) => capitalize(studies?.find((s) => s.id === id)?.label ?? id);
  const totals = (studies ?? []).map((s) => {
    const mine = requests.filter((r) => r.study === s.id);
    // An answer proved for another study says nothing about this one: it isn't counted.
    const answered = mine.flatMap((r) =>
      r.answer && r.answer !== "other study" ? [r.answer] : [],
    );
    return {
      study: s,
      yes: answered.filter((a) => a.eligible).length,
      no: answered.filter((a) => !a.eligible).length,
      waiting: mine.filter((r) => r.answer === null).length,
      // The same patient always has the same pseudonym in a study: count them once.
      people: new Set(answered.map((a) => a.participant)).size,
    };
  });

  return (
    <>
      <h1 className="title">{t("nav.researcher")}</h1>
      <p className="lede">{t("researcher.lede")}</p>
      <p className="notice" role="note">
        <strong>{t("researcher.notLearned.strong")}</strong> {t("researcher.notLearned.text")}
      </p>
      {error && (
        <p className="status status--error" role="alert">
          {error}
        </p>
      )}

      {studies === null ? (
        <p className="muted">{t("view.setUpFirst")}</p>
      ) : (
        <>
          <section className="section" aria-labelledby="studies-heading">
            <h2 id="studies-heading" className="heading">
              {t("researcher.studies")}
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
            <p className="hint">{t("researcher.consents", { count: consents })}</p>
          </section>

          <section className="section" aria-labelledby="new-heading">
            <h2 id="new-heading" className="heading">
              {t("researcher.new")}
            </h2>
            <p className="lede lede--tight">{t("researcher.newText")}</p>
            <fieldset className="patients">
              <legend className="label">{t("researcher.study")}</legend>
              {studies.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="bracketed"
                  aria-pressed={study === s.id}
                  onClick={() => setStudy(s.id)}
                >
                  {capitalize(s.label)}
                </button>
              ))}
            </fieldset>
            <p>
              <button type="button" className="bracketed" onClick={() => void create()}>
                {t("researcher.create")}
              </button>
            </p>
            {created && (
              <div className="card-box">
                <QrCode value={created} label={t("researcher.qrLabel")} />
                <div>
                  <p className="muted">{t("researcher.code")}</p>
                  <code className="block break">{created}</code>
                  <p className="hint">{t("researcher.handOver")}</p>
                  <p>
                    <button type="button" className="bracketed" onClick={() => void copy()}>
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

          <section className="section" aria-labelledby="requests-heading">
            <h2 id="requests-heading" className="heading">
              {t("researcher.requests")}
            </h2>
            {requests.length === 0 ? (
              <p className="muted">{t("researcher.noRequests")}</p>
            ) : (
              <>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">{t("researcher.when")}</th>
                        <th scope="col">{t("researcher.study")}</th>
                        <th scope="col">{t("researcher.key")}</th>
                        <th scope="col">{t("researcher.answer")}</th>
                        <th scope="col">{t("researcher.participant")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {requests.map((r) => (
                        <tr key={r.requestKey}>
                          <td>{r.at.slice(0, 16).replace("T", " ")}</td>
                          <td>{labelOf(r.study)}</td>
                          <td>
                            <code>{short(r.requestKey)}</code>
                          </td>
                          <td>
                            <strong>
                              {r.answer === null
                                ? t("researcher.waiting")
                                : r.answer === "other study"
                                  ? t("researcher.otherStudy")
                                  : r.answer.eligible
                                    ? t("researcher.yes")
                                    : t("researcher.no")}
                            </strong>
                          </td>
                          <td>
                            {r.answer && r.answer !== "other study" ? (
                              <code>{short(r.answer.participant)}</code>
                            ) : (
                              "—"
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="hint">{t("researcher.waitingNote")}</p>
                <h3 className="heading-sm">{t("researcher.totals")}</h3>
                <ul className="answers">
                  {totals.map((x) => (
                    <li key={x.study.id}>
                      <strong>
                        {capitalize(x.study.label)}
                        {lang === "fr" ? " :" : ":"}
                      </strong>{" "}
                      {t("researcher.totalsLine", {
                        yes: x.yes,
                        no: x.no,
                        waiting: x.waiting,
                        people: x.people,
                      })}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </>
      )}
    </>
  );
}
