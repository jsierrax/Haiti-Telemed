import { FIELDS, LIMITS } from "@telesphoros/backend/data/fields";
import type { VisitBundle } from "@telesphoros/backend/storage/bundle";
import type { VisitInput } from "../../lib/api";
import { type Problem, readValue, sanitizeNumericInput, warningsOf } from "../../lib/visitForm";
import { type ProdKey, useProdT } from "../i18n";
import { commitmentHex, parsePatientCard } from "../visitCopy";

/** The visit's fields in the order of the consultation, checked as the demo checks them. */
export const FORM_FIELDS = FIELDS.map((f) => ({ ...f }));
export const FORM_LIMITS = {
  ...LIMITS,
  sexes: [...LIMITS.sexes],
  languages: [...LIMITS.languages],
};

/** The form's sections, in the order of the consultation. */
export type FormGroup = "patient" | "triage" | "labs" | "doctor";

/** The fields of each section, in the order of the consultation. */
export const GROUP_FIELDS: Record<FormGroup, readonly string[]> = {
  patient: ["patientRef", "localId", "age", "sex", "language", "visitDate"],
  triage: FORM_FIELDS.filter((f) => f.group === "triage").map((f) => f.key),
  labs: FORM_FIELDS.filter((f) => f.group === "labs").map((f) => f.key),
  doctor: ["ecg", "otoscope"],
};

export type ReturningPatient = {
  readonly patientRef: string;
  /** `tpc1.<ref>.<encPub>` when the clinic has their encryption key, else `<ref>`. */
  readonly card: string;
  readonly localId: string;
  readonly age: number;
  readonly sex: "F" | "M";
  readonly language: "ht" | "fr";
  readonly lastDate: string;
};

/**
 * Distinct patients seen at this clinic, most recent first, with their latest demographics and
 * stored encryption card key (if any), for one-click selection on return visits.
 */
export function returningPatientsOf(
  visits: readonly VisitBundle[],
  visitKeys?: Record<string, string> | null,
): ReturningPatient[] {
  const seen = new Map<string, ReturningPatient>();
  const keys = new Map<string, string>();
  for (let i = visits.length - 1; i >= 0; i--) {
    const b = visits[i];
    if (!b) continue;
    if (!keys.has(b.patientRef)) {
      const pub = visitKeys?.[commitmentHex(b)];
      if (pub) keys.set(b.patientRef, pub);
    }
    if (!seen.has(b.patientRef)) {
      seen.set(b.patientRef, {
        patientRef: b.patientRef,
        card: b.patientRef,
        localId: b.visit.patient.syntheticId,
        age: b.visit.patient.age,
        sex: b.visit.patient.sex,
        language: b.visit.patient.language,
        lastDate: b.visit.visitDate,
      });
    }
  }
  return [...seen.values()].map((p) => {
    const pub = keys.get(p.patientRef);
    return pub ? { ...p, card: `tpc1.${p.patientRef}.${pub}` } : p;
  });
}

/** The most recent visit recorded by this clinic for the patient named on `rawCard`, or null. */
export function latestVisitFor(
  visits: readonly VisitBundle[],
  rawCard: string,
  onlyDate?: string,
): VisitBundle | null {
  const card = parsePatientCard(rawCard);
  if (!card) return null;
  for (let i = visits.length - 1; i >= 0; i--) {
    const v = visits[i];
    if (v && v.patientRef === card.patientRef && (!onlyDate || v.visit.visitDate === onlyDate)) {
      return v;
    }
  }
  return null;
}

/** The 6 lab values of a previous visit as form strings (never copies triage vitals). */
export function labValuesOf(bundle: VisitBundle): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of GROUP_FIELDS.labs) {
    const val = bundle.visit.labs[key as keyof VisitBundle["visit"]["labs"]];
    if (val !== undefined) out[key] = String(val);
  }
  return out;
}

/**
 * Where a section stands: the number of its fields to correct, once checked, otherwise whether it
 * is filled in. The doctor's notes are optional, so that section is always done.
 */
export function sectionState(
  group: FormGroup,
  input: VisitInput,
  patientRef: string,
  problems: Record<string, Problem>,
): "done" | "toFill" | number {
  const wrong = GROUP_FIELDS[group].filter((k) => problems[k]).length;
  if (wrong > 0) return wrong;
  if (group === "doctor") return "done";
  const p = input.patient;
  const values =
    group === "patient"
      ? [patientRef, p.localId, p.age, p.sex, p.language, input.visitDate]
      : GROUP_FIELDS[group].map((k) => input.values[k] ?? "");
  return values.every((v) => v.trim() !== "") ? "done" : "toFill";
}

type Translate = (key: ProdKey, values?: Record<string, string | number>) => string;

const STATIC_LABELS: Record<string, ProdKey> = {
  patientRef: "visit.pseudonym",
  localId: "visit.localId",
  age: "visit.age",
  sex: "visit.sex",
  language: "visit.language",
  visitDate: "visit.date",
  ecg: "visit.ecg",
  otoscope: "visit.otoscope",
};

/** The reader-facing label of a visit form field, for inline errors and the bottom summary. */
export function visitFieldLabel(id: string, t: Translate): string {
  const key = STATIC_LABELS[id];
  if (key) return t(key);
  const f = FORM_FIELDS.find((x) => x.key === id);
  return f ? t(`field.${f.key}` as ProdKey) : id;
}

/** What is wrong with a visit form field, in terms specific enough to fix it. */
export function visitProblemText(id: string, problem: Problem, t: Translate, lang: string): string {
  const num = (n: number) =>
    new Intl.NumberFormat(lang, { maximumFractionDigits: 2, useGrouping: false }).format(n);
  if (id === "patientRef" && problem === "invalid") return t("problem.patientRef");
  if (id === "visitDate" && problem === "invalid") return t("problem.date");
  if (id === "localId" && problem === "tooLong")
    return t("problem.maxLength", { max: LIMITS.localIdMax });
  if ((id === "ecg" || id === "otoscope") && problem === "tooLong")
    return t("problem.maxLength", { max: LIMITS.notesMax });
  const f = FORM_FIELDS.find((x) => x.key === id);
  if (f) return t(`problem.${problem}`, { min: num(f.min), max: num(f.max), decimals: f.decimals });
  if (id === "age") return t(`problem.${problem}`, { min: 0, max: LIMITS.ageMax, decimals: 0 });
  return t(`problem.${problem}`, { min: "", max: "", decimals: 0 });
}

type InputProps = {
  id: string;
  "aria-invalid": true | undefined;
  "aria-describedby": string | undefined;
};

/**
 * The clinic's visit form: the patient (nurse), triage, labs and the doctor's notes. Each problem
 * is shown on its field, for screen readers too. With `only`, just that section, for a page that
 * shows each section on its own (its title then comes from the page).
 */
export function VisitFormFields({
  input,
  setInput,
  patientRef,
  setPatientRef,
  problems,
  only,
  patientCardAction,
}: {
  input: VisitInput;
  setInput: (f: (v: VisitInput) => VisitInput) => void;
  patientRef: string;
  setPatientRef: (v: string) => void;
  problems: Record<string, Problem>;
  only?: FormGroup;
  /** Optional control rendered with the Patient's pseudonym field (e.g. a QR scanner). */
  patientCardAction?: React.ReactNode;
}) {
  const { t, lang } = useProdT();
  const problemText = (id: string, problem: Problem) => visitProblemText(id, problem, t, lang);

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
  const setPatient = (key: keyof VisitInput["patient"], value: string) =>
    setInput((v) => ({ ...v, patient: { ...v.patient, [key]: value } }));
  const shown = (group: FormGroup) => !only || only === group;
  // Each section keeps its legend for screen readers; the page shows the title when it gives one.
  const legend = only ? "visually-hidden" : "heading-sm";
  const measured = (f: (typeof FORM_FIELDS)[number]) =>
    field(
      f.key,
      t(`field.${f.key}` as ProdKey),
      (props) => (
        <input
          {...props}
          inputMode={f.decimals === 0 ? "numeric" : "decimal"}
          autoComplete="off"
          value={input.values[f.key] ?? ""}
          onChange={(e) => {
            const value = sanitizeNumericInput(e.target.value, f.decimals);
            setInput((v) => ({ ...v, values: { ...v.values, [f.key]: value } }));
          }}
        />
      ),
      f.unit,
    );

  return (
    <>
      {shown("patient") && (
        <fieldset className="form-group">
          <legend className={legend}>{t("visit.group.patient")}</legend>
          <p className="hint">{t("visit.pseudonymHint")}</p>
          {field("patientRef", t("visit.pseudonym"), (props) => (
            <>
              <input
                {...props}
                className="input--wide"
                autoComplete="off"
                spellCheck={false}
                value={patientRef}
                onChange={(e) => setPatientRef(e.target.value)}
              />
              {patientCardAction}
            </>
          ))}
          <div className="field-grid">
            {field("localId", t("visit.localId"), (props) => (
              <input
                {...props}
                autoComplete="off"
                value={input.patient.localId}
                onChange={(e) => setPatient("localId", e.target.value)}
              />
            ))}
            {field("age", t("visit.age"), (props) => (
              <input
                {...props}
                inputMode="numeric"
                autoComplete="off"
                value={input.patient.age}
                onChange={(e) => setPatient("age", sanitizeNumericInput(e.target.value, 0))}
              />
            ))}
            {field("sex", t("visit.sex"), (props) => (
              <select
                {...props}
                value={input.patient.sex}
                onChange={(e) => setPatient("sex", e.target.value)}
              >
                <option value="">—</option>
                <option value="F">{t("visit.sex.F")}</option>
                <option value="M">{t("visit.sex.M")}</option>
              </select>
            ))}
            {field("language", t("visit.language"), (props) => (
              <select
                {...props}
                value={input.patient.language}
                onChange={(e) => setPatient("language", e.target.value)}
              >
                <option value="">—</option>
                <option value="ht">{t("visit.language.ht")}</option>
                <option value="fr">{t("visit.language.fr")}</option>
              </select>
            ))}
            {field("visitDate", t("visit.date"), (props) => (
              <input
                {...props}
                type="date"
                value={input.visitDate}
                onChange={(e) => {
                  const value = e.target.value;
                  setInput((v) => ({ ...v, visitDate: value }));
                }}
              />
            ))}
          </div>
        </fieldset>
      )}

      {shown("triage") && (
        <fieldset className="form-group">
          <legend className={legend}>{t("visit.group.triage")}</legend>
          <div className="field-grid">
            {FORM_FIELDS.filter((f) => f.group === "triage").map(measured)}
          </div>
        </fieldset>
      )}

      {shown("labs") && (
        <fieldset className="form-group">
          <legend className={legend}>{t("visit.group.labs")}</legend>
          <div className="field-grid">
            {FORM_FIELDS.filter((f) => f.group === "labs").map(measured)}
          </div>
        </fieldset>
      )}

      {shown("doctor") && (
        <fieldset className="form-group">
          <legend className={legend}>{t("visit.group.doctor")}</legend>
          {(["ecg", "otoscope"] as const).map((note) =>
            field(note, t(`visit.${note}`), (props) => (
              <textarea
                {...props}
                rows={2}
                value={input.notes[note]}
                onChange={(e) => {
                  const value = e.target.value;
                  setInput((v) => ({ ...v, notes: { ...v.notes, [note]: value } }));
                }}
              />
            )),
          )}
        </fieldset>
      )}
    </>
  );
}

/** The checked visit before recording: every value with its unit, and warnings for unusual ones. */
export function VisitReview({ input, patientRef }: { input: VisitInput; patientRef: string }) {
  const { t, lang } = useProdT();
  const num = (n: number) =>
    new Intl.NumberFormat(lang, { maximumFractionDigits: 2, useGrouping: false }).format(n);
  const warnings = warningsOf(input, FORM_FIELDS);
  return (
    <>
      <dl className="kv kv--grid">
        <div>
          <dt>{t("visit.pseudonym")}</dt>
          <dd>
            <code>
              {(parsePatientCard(patientRef)?.patientRef ?? patientRef.trim()).slice(0, 16)}…
            </code>
          </dd>
        </div>
        <div>
          <dt>{t("visit.localId")}</dt>
          <dd>{input.patient.localId}</dd>
        </div>
        <div>
          <dt>{t("visit.date")}</dt>
          <dd>{input.visitDate}</dd>
        </div>
        {FORM_FIELDS.map((f) => {
          const r = readValue(input.values[f.key] ?? "", f);
          return (
            <div key={f.key}>
              <dt>{t(`field.${f.key}` as ProdKey)}</dt>
              <dd>
                {r.value === null ? "—" : num(r.value)} {f.unit}
              </dd>
            </div>
          );
        })}
      </dl>
      {warnings.length > 0 && (
        <ul className="warnings" aria-label={t("visit.warnings")}>
          {warnings.map((w) => (
            <li key={`${w.field}-${w.kind}`}>
              {w.kind === "diastolic"
                ? t("warn.diastolic")
                : t("warn.unusual", {
                    field: t(`field.${w.field}` as ProdKey),
                    min: num(w.spec?.warnMin ?? 0),
                    max: num(w.spec?.warnMax ?? 0),
                    unit: w.spec?.unit ?? "",
                  })}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
