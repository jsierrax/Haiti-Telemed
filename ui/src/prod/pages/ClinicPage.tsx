import { EntryError, visitFromInput } from "@telesphoros/backend/data/entry";
import { toRecord } from "@telesphoros/backend/data/record";
import { CLINICS } from "@telesphoros/backend/data/synthetic";
import { commitmentOf, newBundle, type VisitBundle } from "@telesphoros/backend/storage/bundle";
import { pureCircuits } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import type { VisitInput } from "../../lib/api";
import { checkVisit, emptyVisit, type Problem, today } from "../../lib/visitForm";
import { useAction } from "../action";
import { stepsOf } from "../actionSteps";
import { activityOf } from "../activity";
import { readUrlOf } from "../chain/read";
import { nextPatientLocalId, VAULT_DRAFTS_KEY, type VisitDraft } from "../clinic/drafts";
import StationsWorkspace from "../clinic/StationsWorkspace";
import ActionStatus from "../components/ActionStatus";
import QrScanner from "../components/QrScanner";
import VisitCopyPanel from "../components/VisitCopyPanel";
import {
  FORM_FIELDS,
  FORM_LIMITS,
  type FormGroup,
  labValuesOf,
  latestVisitFor,
  returningPatientsOf,
  sectionState,
  VisitFormFields,
  VisitReview,
  visitFieldLabel,
  visitProblemText,
} from "../components/VisitForm";
import { useHistory } from "../history";
import { type ProdKey, useProdT } from "../i18n";
import { inspectorItems } from "../inspectorItems";
import { defaultProver } from "../ProverChoice";
import type { Prover, Settings } from "../settings";
import RoleLayout from "../shell/RoleLayout";
import Sidebar from "../shell/Sidebar";
import { shortAddress } from "../shell/WalletChip";
import { useLedger, useVaultEntry } from "../store";
import ActivityList from "../ui/ActivityList";
import Chip from "../ui/Chip";
import { DetailPanel, DetailSection, PropertyTiles, ViewLayout } from "../ui/DetailPanel";
import Disclosure from "../ui/Disclosure";
import FieldRows from "../ui/FieldRows";
import { Icon, IsoIcon } from "../ui/Icon";
import { ItemRow, ItemSection, ViewHead } from "../ui/ItemList";
import PrimaryButton from "../ui/PrimaryButton";
import QrTile from "../ui/QrTile";
import Segmented from "../ui/Segmented";
import StatusPill from "../ui/StatusPill";
import Timeline from "../ui/Timeline";
import { fromHex, toHex } from "../vault";
import { ICONS, useView, viewKey } from "../views";
import { commitmentHex, parsePatientCard } from "../visitCopy";
import WalletPanel, { ReconnectWalletButton } from "../WalletPanel";
import { currentConnection, subscribeConnection } from "../wallet";

/** The clinic's identity, kept in its browser: its secret and which pilot site it is. */
type Identity = { readonly secret: Uint8Array; readonly site: (typeof CLINICS)[number] };

type Stage = "form" | "review" | "done";

/** A section of the form that can be folded, with whether it is done or has fields to correct. */
function FormSection({
  title,
  pill,
  defaultOpen = false,
  children,
}: {
  title: string;
  pill: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details className="form-section" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="form-section__summary">
        <span className="form-section__title">{title}</span>
        {pill}
      </summary>
      <div className="form-section__body">{children}</div>
    </details>
  );
}

/**
 * A clinic records visits: the full record stays in its browser, encrypted; only a salted
 * commitment goes on-chain. The patient gets a copy of the visit. The form is on the left, in the
 * order of the consultation; the review, the stages and the copy stay in view on the right.
 */
export default function ClinicPage({ settings }: { settings: Settings }) {
  const { t, lang } = useProdT();
  const connection = useSyncExternalStore(subscribeConnection, currentConnection);
  const readUrl = readUrlOf(settings, connection);
  const {
    ledger,
    error: readError,
    refresh,
  } = useLedger(connection ? readUrl : null, settings.contractAddress);
  const [identity, setIdentity] = useVaultEntry<Identity>("clinic/identity");
  const [visits, setVisits] = useVaultEntry<VisitBundle[]>("clinic/visits");
  const [visitKeys, setVisitKeys] = useVaultEntry<Record<string, string>>("clinic/visitKeys");
  const [prover, setProver] = useState<Prover>(defaultProver(settings.provers));
  const action = useAction("clinic");
  const history = useHistory("clinic");

  const [site, setSite] = useState<string>("");
  const [stage, setStage] = useState<Stage>("form");
  const [input, setInputState] = useState<VisitInput>(() => {
    const base = emptyVisit();
    return { ...base, patient: { ...base.patient, localId: nextPatientLocalId([], "Aquin") } };
  });
  const [localIdEdited, setLocalIdEdited] = useState(false);
  const [patientRef, setPatientRefState] = useState("");
  const [problems, setProblems] = useState<Record<string, Problem>>({});
  const [checked, setChecked] = useState(false);
  const [recorded, setRecorded] = useState<VisitBundle | null>(null);
  const [recordedEncPub, setRecordedEncPub] = useState<string | null>(null);
  const [scanningCard, setScanningCard] = useState(false);
  const [given, setGiven] = useVaultEntry<string[]>("clinic/given");
  const [givenNow, setGivenNow] = useState<string[] | null>(null);
  const [drafts, setDrafts] = useVaultEntry<VisitDraft[]>(VAULT_DRAFTS_KEY);
  const view = useView("clinic");
  const [selected, setSelected] = useState<string | null>(null);

  const returningPatients = returningPatientsOf(visits ?? [], visitKeys);
  const suggestedLocalId = nextPatientLocalId(
    [
      ...(visits ?? []).map((v) => v.visit.patient.syntheticId),
      ...(drafts ?? []).flatMap((d) => [d.id, d.checkIn.localId]),
    ],
    identity?.site ?? "Aquin",
  );

  // Keep Clinic's patient ID prefilled with the next sequential ID until staff edit it or pick a returning patient.
  useEffect(() => {
    if (localIdEdited) return;
    setInputState((prev) =>
      prev.patient.localId === suggestedLocalId
        ? prev
        : { ...prev, patient: { ...prev.patient, localId: suggestedLocalId } },
    );
  }, [localIdEdited, suggestedLocalId]);

  const selectedPatientRef = parsePatientCard(patientRef)?.patientRef ?? "";
  const lastVisit = latestVisitFor(visits ?? [], patientRef);
  const todayVisit = latestVisitFor(visits ?? [], patientRef, today());

  const pickReturningPatient = (ref: string) => {
    setScanningCard(false);
    if (ref === "") {
      setPatientRefState("");
      setLocalIdEdited(false);
      const blank: VisitInput = {
        ...input,
        patient: { ...emptyVisit().patient, localId: suggestedLocalId },
      };
      setInputState(blank);
      if (checked) setProblems(checkVisit(blank, "", FORM_FIELDS, FORM_LIMITS));
      if (stage === "review") setStage("form");
      return;
    }
    const chosenPatient = returningPatients.find((p) => p.patientRef === ref);
    if (!chosenPatient) return;
    setPatientRefState(chosenPatient.card);
    setLocalIdEdited(true);
    const nextInput: VisitInput = {
      ...input,
      patient: {
        localId: chosenPatient.localId,
        age: String(chosenPatient.age),
        sex: chosenPatient.sex,
        language: chosenPatient.language,
      },
    };
    setInputState(nextInput);
    if (checked) setProblems(checkVisit(nextInput, chosenPatient.card, FORM_FIELDS, FORM_LIMITS));
    if (stage === "review") setStage("form");
  };

  const patientDetailsFrom = (prev: VisitBundle): VisitInput["patient"] => ({
    localId: prev.visit.patient.syntheticId,
    age: String(prev.visit.patient.age),
    sex: prev.visit.patient.sex,
    language: prev.visit.patient.language,
  });

  const applyPatientDetails = (prev: VisitBundle) => {
    setLocalIdEdited(true);
    setInput((v) => ({ ...v, patient: patientDetailsFrom(prev) }));
  };

  const applyTodayLabs = (prev: VisitBundle) => {
    setInput((v) => ({ ...v, values: { ...v.values, ...labValuesOf(prev) } }));
  };

  // A change to the form after the check goes back to the form: the review must show what is recorded.
  // Once checked, keep the error list in sync as each field is corrected.
  const setInput = (f: (v: VisitInput) => VisitInput) => {
    setInputState((prev) => {
      const next = f(prev);
      if (next.patient.localId !== prev.patient.localId) setLocalIdEdited(true);
      if (checked) setProblems(checkVisit(next, patientRef, FORM_FIELDS, FORM_LIMITS));
      return next;
    });
    if (stage === "review") setStage("form");
  };
  const setPatientRef = (v: string) => {
    setPatientRefState(v);
    const prev = latestVisitFor(visits ?? [], v);
    let nextInput = input;
    if (
      prev &&
      (!localIdEdited || input.patient.localId === "") &&
      input.patient.age === "" &&
      input.patient.sex === "" &&
      input.patient.language === ""
    ) {
      setLocalIdEdited(true);
      nextInput = { ...input, patient: patientDetailsFrom(prev) };
      setInputState(nextInput);
    }
    if (checked) setProblems(checkVisit(nextInput, v, FORM_FIELDS, FORM_LIMITS));
    if (stage === "review") setStage("form");
  };

  const focusField = (fieldId: string) => {
    const el = document.getElementById(`f-${fieldId}`);
    if (!el) return;
    const details = el.closest("details");
    if (details) details.open = true;
    el.scrollIntoView?.({ behavior: "smooth", block: "center" });
    el.focus();
  };

  const createIdentity = async () => {
    const chosen = CLINICS.find((c) => c === site);
    if (!chosen) return;
    await setIdentity({ secret: crypto.getRandomValues(new Uint8Array(32)), site: chosen });
  };

  const clinicId = identity ? pureCircuits.clinicId(identity.secret) : null;
  const registered = !!(clinicId && ledger?.clinics.findPathForLeaf(clinicId));

  const review = () => {
    const found = checkVisit(input, patientRef, FORM_FIELDS, FORM_LIMITS);
    setProblems(found);
    setChecked(true);
    if (Object.keys(found).length === 0) setStage("review");
  };

  const record = async () => {
    if (!identity || !clinicId || !connection || !readUrl) return;
    let visit: ReturnType<typeof visitFromInput>;
    try {
      visit = visitFromInput(input, identity.site);
    } catch (err) {
      if (err instanceof EntryError) {
        setProblems({ [err.field]: err.problem as Problem });
        setStage("form");
        return;
      }
      throw err;
    }
    const card = parsePatientCard(patientRef);
    if (!card) {
      setProblems({ patientRef: "invalid" });
      setStage("form");
      return;
    }
    const patient = fromHex(card.patientRef);
    const bundle = newBundle(visit, clinicId, patient, (n) =>
      crypto.getRandomValues(new Uint8Array(n)),
    );
    const leaf = commitmentOf(bundle);
    document.querySelector(".detail-panel")?.scrollTo?.({ top: 0, behavior: "smooth" });
    const done = await action.run(
      {
        circuit: "recordVisit",
        args: [patient, toRecord(visit), fromHex(bundle.salt)],
        privateState: { secretKey: identity.secret, visit: null },
        landing: { kind: "visit", leaf: toHex(leaf) },
        subject: visit.patient.syntheticId,
      },
      { settings, connection, prover, readUrl },
    );
    if (done) {
      await setVisits([...(visits ?? []), bundle]);
      if (card.encPub) {
        await setVisitKeys({ ...(visitKeys ?? {}), [commitmentHex(bundle)]: card.encPub });
      }
      setRecorded(bundle);
      setRecordedEncPub(card.encPub);
      setStage("done");
      refresh();
    }
  };

  const another = () => {
    const base = emptyVisit();
    setLocalIdEdited(false);
    setInputState({
      ...base,
      patient: { ...base.patient, localId: suggestedLocalId },
    });
    setPatientRefState("");
    setProblems({});
    setChecked(false);
    setRecorded(null);
    setRecordedEncPub(null);
    setScanningCard(false);
    action.reset();
    setStage("form");
  };

  const pillOf = (group: FormGroup) => {
    const state = sectionState(group, input, patientRef, checked ? problems : {});
    if (typeof state === "number") {
      return (
        <StatusPill kind="danger">{t("clinic.section.toCorrect", { count: state })}</StatusPill>
      );
    }
    return state === "done" ? (
      <StatusPill kind="success">{t("clinic.section.done")}</StatusPill>
    ) : (
      <StatusPill kind="neutral">{t("clinic.section.toFill")}</StatusPill>
    );
  };

  const steps = stepsOf(action, { prover, payer: "own" }, t);
  const canRecord = identity && registered && connection;
  const all = [...(visits ?? [])].reverse();
  // Ticked at once; the vault keeps it a moment later.
  const givenSet = new Set(givenNow ?? given ?? []);
  const toGive = all.filter((v) => !givenSet.has(commitmentHex(v)));
  const ofToday = all.filter((v) => v.visit.visitDate === today());
  const markGiven = async (v: VisitBundle, yes: boolean) => {
    const id = commitmentHex(v);
    const rest = [...givenSet].filter((g) => g !== id);
    const next = yes ? [...rest, id] : rest;
    setGivenNow(next);
    await setGiven(next);
  };

  /** The copy, and whether the patient has it. */
  const copyBlock = (v: VisitBundle, encPubOverride?: string | null) => {
    const id = commitmentHex(v);
    const encPub = encPubOverride ?? visitKeys?.[id] ?? null;
    return (
      <>
        <VisitCopyPanel bundle={v} encPub={encPub} />
        <label className="check-row">
          <input
            type="checkbox"
            checked={givenSet.has(id)}
            onChange={(e) => void markGiven(v, e.target.checked)}
          />{" "}
          {t("clinic.given")}
        </label>
      </>
    );
  };

  const visitRow = (v: VisitBundle) => {
    const id = commitmentHex(v);
    const has = givenSet.has(id);
    return (
      <ItemRow
        key={id}
        testId="visit-row"
        state="done"
        title={`${v.visit.patient.syntheticId} · ${v.visit.patient.age} ${v.visit.patient.sex}`}
        stateText={t("ui.onLedger")}
        selected={selected === id}
        onSelect={() => setSelected(selected === id ? null : id)}
        chips={
          <>
            <Chip icon="calendar">{v.visit.visitDate}</Chip>
            <Chip mono>{`${v.visit.labs.glucose} mg/dL`}</Chip>
            {!has && <Chip kind="box">{t("clinic.notGiven")}</Chip>}
          </>
        }
        end={<Chip kind="ledger">{t("ui.onLedger")}</Chip>}
      />
    );
  };

  const visitList = (list: readonly VisitBundle[], empty: string) => {
    if (list.length === 0) return <p className="muted">{empty}</p>;
    const byDay = new Map<string, VisitBundle[]>();
    for (const v of list)
      byDay.set(v.visit.visitDate, [...(byDay.get(v.visit.visitDate) ?? []), v]);
    return (
      <div data-testid="clinic-visits">
        {[...byDay].map(([day, vs]) => (
          <ItemSection key={day} title={day} count={vs.length}>
            {vs.map(visitRow)}
          </ItemSection>
        ))}
      </div>
    );
  };

  const chosen = all.find((v) => commitmentHex(v) === selected) ?? null;
  const visitPanel = chosen ? (
    <DetailPanel
      title={`${chosen.visit.patient.syntheticId} · ${chosen.visit.patient.age} ${chosen.visit.patient.sex}`}
      subtitle={chosen.visit.visitDate}
      onClose={() => setSelected(null)}
      focusOnOpen
    >
      <DetailSection title={t("ui.properties")}>
        <PropertyTiles
          items={[
            {
              key: "status",
              icon: "shield-check",
              label: t("admin.onLedger"),
              value: t("ui.onLedger"),
              strong: true,
            },
            {
              key: "date",
              icon: "calendar-days",
              label: t("visit.date"),
              value: chosen.visit.visitDate,
            },
            {
              key: "glucose",
              icon: "chart-column",
              label: t("field.glucose"),
              value: `${chosen.visit.labs.glucose} mg/dL`,
            },
            {
              key: "copy",
              icon: "inbox",
              label: t("clinic.copy"),
              value: givenSet.has(commitmentHex(chosen))
                ? t("clinic.copyGiven")
                : t("clinic.notGiven"),
            },
          ]}
        />
      </DetailSection>
      {copyBlock(chosen)}
      <Disclosure
        publicItems={[{ label: t("disclosure.commitment"), value: commitmentHex(chosen) }]}
        privateItems={[{ label: t("clinic.theRecord"), value: t("clinic.everyValue") }]}
      />
    </DetailPanel>
  ) : null;

  // While writing: the stages at the top once started, then the review or the patient's copy.
  const newPanel =
    stage === "review" || steps || (stage === "done" && recorded) ? (
      <DetailPanel
        title={stage === "review" && !steps ? t("clinic.review") : t("clinic.newVisit")}
        onClose={() => (action.busy ? undefined : stage === "done" ? another() : setStage("form"))}
      >
        {steps && (
          <DetailSection title={t("ui.timeline")}>
            <Timeline steps={steps} label={t("steps.label")} announce={false} />
          </DetailSection>
        )}
        <ActionStatus {...action} network={settings.networkId} />
        {stage === "review" && canRecord && (
          <section aria-labelledby="detail-panel-title">
            <div className="review">
              <VisitReview input={input} patientRef={patientRef} />
            </div>
            <p className="notice" role="note">
              {t("clinic.public")}
            </p>
            <div className="actions-row">
              <button
                type="button"
                className="bracketed"
                disabled={action.busy}
                onClick={() => setStage("form")}
              >
                {t("clinic.back")}
              </button>
            </div>
            <PrimaryButton disabled={action.busy} onPress={() => void record()}>
              {t("clinic.record")}
            </PrimaryButton>
          </section>
        )}
        {action.result && (
          <Disclosure
            publicItems={inspectorItems(action.result.disclosure.public, t)}
            privateItems={inspectorItems(action.result.disclosure.private, t)}
            transaction={{
              id: action.result.txId,
              bytes: action.result.bytes,
              hex: action.result.provenHex,
            }}
          />
        )}
        {stage === "done" && recorded && (
          <>
            {copyBlock(recorded, recordedEncPub)}
            <p>
              <button type="button" className="bracketed" onClick={another}>
                {t("clinic.another")}
              </button>
            </p>
          </>
        )}
      </DetailPanel>
    ) : null;

  const standingPill =
    ledger === null ? (
      "…"
    ) : registered ? (
      <StatusPill kind="success">{t("clinic.pill.registered")}</StatusPill>
    ) : (
      <StatusPill kind="neutral">{t("clinic.pill.notRegistered")}</StatusPill>
    );

  const standing = identity && clinicId && (
    <details
      className="form-section form-section--card"
      aria-labelledby="clinic-id-heading"
      data-testid="clinic-standing"
    >
      <summary className="form-section__summary">
        <h2 id="clinic-id-heading" className="form-section__heading">
          {identity.site}
        </h2>
        {connection && (
          <span
            data-testid={
              ledger === null
                ? undefined
                : registered
                  ? "clinic-registered"
                  : "clinic-not-registered"
            }
          >
            {standingPill}
          </span>
        )}
      </summary>
      <div className="form-section__body">
        {connection && (
          <FieldRows
            label={identity.site}
            rows={[
              {
                label: t("wallet.title"),
                value: shortAddress(connection.addresses.unshielded),
                mono: true,
                action: (
                  <ReconnectWalletButton networkId={settings.networkId} className="link-button" />
                ),
              },
              {
                label: t("clinic.status"),
                value: standingPill,
              },
            ]}
          />
        )}
        <QrTile
          value={toHex(clinicId)}
          label={t("clinic.qrLabel")}
          caption={t("clinic.giveId")}
          textTestId="clinic-id"
        />
        {!registered && connection && (
          <button type="button" className="bracketed" onClick={refresh}>
            {t("clinic.checkAgain")}
          </button>
        )}
      </div>
    </details>
  );

  const setupCard = identity === null && (
    <section className="section" aria-labelledby="identity-heading">
      <h2 id="identity-heading" className="heading">
        {t("clinic.setup.title")}
      </h2>
      <p className="hint">{t("clinic.setup.hint")}</p>
      <div className="field">
        <label htmlFor="clinic-site">{t("clinic.setup.site")}</label>
        <select id="clinic-site" value={site} onChange={(e) => setSite(e.target.value)}>
          <option value="">—</option>
          {CLINICS.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
      <button
        type="button"
        className="bracketed"
        disabled={site === ""}
        onClick={() => void createIdentity()}
      >
        {t("clinic.setup.create")}
      </button>
    </section>
  );

  let body: ReactNode;
  if (view === "new") {
    body = (
      <>
        {standing}
        <ViewLayout centered panel={newPanel}>
          {!connection && (
            <>
              <WalletPanel networkId={settings.networkId} />
              <p className="notice">{t("clinic.needWallet")}</p>
            </>
          )}
          {setupCard}
          {canRecord && stage !== "done" && (
            <section className="section compose" aria-labelledby="visit-heading">
              <h2 id="visit-heading" className="heading">
                {t("clinic.newVisit")}
              </h2>
              <p className="notice" role="note">
                {t("network.synthetic")}
              </p>
              <form
                className="visit-form"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  review();
                }}
              >
                {(["patient", "triage", "labs", "doctor"] as const).map((group) => (
                  <FormSection
                    key={group}
                    title={t(`visit.group.${group}`)}
                    pill={pillOf(group)}
                    defaultOpen={group === "patient"}
                  >
                    {group === "patient" && returningPatients.length > 0 && (
                      <div className="field">
                        <label htmlFor="returning-patient-pick">{t("visit.returningPick")}</label>
                        <select
                          id="returning-patient-pick"
                          value={
                            returningPatients.some((p) => p.patientRef === selectedPatientRef)
                              ? selectedPatientRef
                              : ""
                          }
                          onChange={(e) => pickReturningPatient(e.target.value)}
                        >
                          <option value="">— {t("visit.newPatient")} —</option>
                          {returningPatients.map((p) => (
                            <option key={p.patientRef} value={p.patientRef}>
                              {`${p.localId} · ${p.age} ${p.sex} (${p.lastDate})`}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {group === "patient" && lastVisit && (
                      <div
                        className="notice notice--form"
                        role="status"
                        data-testid="returning-patient"
                      >
                        <p>
                          {lastVisit.visit.visitDate === today()
                            ? t("visit.returningToday")
                            : t("visit.returning", { date: lastVisit.visit.visitDate })}
                        </p>
                        {(input.patient.localId !== lastVisit.visit.patient.syntheticId ||
                          input.patient.age !== String(lastVisit.visit.patient.age) ||
                          input.patient.sex !== lastVisit.visit.patient.sex ||
                          input.patient.language !== lastVisit.visit.patient.language) && (
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => applyPatientDetails(lastVisit)}
                          >
                            {t("visit.reuseDetails")}
                          </button>
                        )}
                      </div>
                    )}
                    {group === "labs" && todayVisit && (
                      <div className="notice notice--form" role="status" data-testid="reuse-labs">
                        <p>{t("visit.reuseLabsHint")}</p>
                        <button
                          type="button"
                          className="bracketed"
                          onClick={() => applyTodayLabs(todayVisit)}
                        >
                          {t("visit.reuseLabs")}
                        </button>
                      </div>
                    )}
                    <VisitFormFields
                      only={group}
                      input={input}
                      setInput={setInput}
                      patientRef={patientRef}
                      setPatientRef={setPatientRef}
                      problems={problems}
                      patientCardAction={
                        group === "patient" ? (
                          scanningCard ? (
                            <QrScanner
                              onText={(text) => {
                                setScanningCard(false);
                                setPatientRef(text.trim());
                              }}
                              onCancel={() => setScanningCard(false)}
                            />
                          ) : (
                            <p className="actions-row">
                              <button
                                type="button"
                                className="bracketed"
                                onClick={() => setScanningCard(true)}
                              >
                                {t("visit.scanCard")}
                              </button>
                            </p>
                          )
                        ) : undefined
                      }
                    />
                  </FormSection>
                ))}
                {Object.keys(problems).length > 0 && (
                  <div className="status status--error" role="alert">
                    <p className="fix-summary">
                      {t("clinic.fix", { count: Object.keys(problems).length })}
                    </p>
                    <ul className="fix-list">
                      {Object.entries(problems).map(([fieldId, problem]) => (
                        <li key={fieldId}>
                          <button
                            type="button"
                            className="link-button fix-list__jump"
                            onClick={() => focusField(fieldId)}
                          >
                            {visitFieldLabel(fieldId, t)}
                          </button>
                          {": "}
                          {visitProblemText(fieldId, problem, t, lang)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <Segmented
                  name="clinic-prover"
                  label={t("prover.legend")}
                  value={prover}
                  onChange={setProver}
                  options={settings.provers.map((p) => ({
                    value: p,
                    label: t(`prover.${p}`),
                    hint: t(`prover.${p}.hint`),
                  }))}
                />
                {stage === "form" && (
                  <PrimaryButton onPress={review}>{t("clinic.toReview")}</PrimaryButton>
                )}
              </form>
            </section>
          )}
        </ViewLayout>
      </>
    );
  } else if (view === "stations") {
    body = (
      <>
        {setupCard}
        <StationsWorkspace
          settings={settings}
          site={identity?.site ?? CLINICS[0]}
          clinicId={clinicId}
          clinicSecret={identity?.secret ?? null}
          registered={registered}
          connection={connection}
          readUrl={readUrl}
          ledger={ledger}
          prover={prover}
          setProver={setProver}
          action={action}
          visits={visits ?? []}
          visitKeys={visitKeys ?? null}
          givenSet={givenSet}
          drafts={drafts ?? []}
          onDraftsChange={setDrafts}
          onMarkGiven={markGiven}
          onVisitRecorded={async (bundle, encPub) => {
            await setVisits([...(visits ?? []), bundle]);
            if (encPub) {
              await setVisitKeys({ ...(visitKeys ?? {}), [commitmentHex(bundle)]: encPub });
            }
          }}
          onRefreshLedger={refresh}
        />
      </>
    );
  } else if (view === "activity") {
    body = (
      <ActivityList
        title={t("activity.title")}
        empty={t("activity.none")}
        items={history.map((e) =>
          activityOf(
            e,
            t,
            (entry) => {
              if (connection && readUrl) {
                void action.retry(entry, { settings, connection, prover, readUrl }).then(refresh);
              }
            },
            lang,
          ),
        )}
      />
    );
  } else {
    body = (
      <ViewLayout panel={visitPanel}>
        {view === "today"
          ? visitList(ofToday, t("clinic.noneToday"))
          : view === "give"
            ? visitList(toGive, t("clinic.noneToGive"))
            : visitList(all, t("clinic.noVisits"))}
      </ViewLayout>
    );
  }

  const LEDES: Record<typeof view, ProdKey> = {
    new: "clinic.lede",
    stations: "clinic.stations.lede",
    today: "clinic.visitsPrivate",
    give: "clinic.give.lede",
    all: "clinic.visitsPrivate",
    activity: "activity.lede",
  };
  const activeDraftCount = (drafts ?? []).filter((d) => d.stage !== "recorded").length;

  return (
    <RoleLayout
      sidebar={
        <Sidebar
          party="clinic"
          counts={{
            stations: activeDraftCount,
            today: ofToday.length,
            give: toGive.length,
            all: all.length,
            activity: history.length,
          }}
        />
      }
    >
      <ViewHead
        icon={
          view === "activity" ? <Icon name="activity" /> : <IsoIcon name={ICONS.clinic[view]} />
        }
        title={t(viewKey("clinic", view))}
        lede={t(LEDES[view])}
      />
      {readError && (
        <p className="status status--error" role="alert">
          {t("action.indexer", { detail: readError })}
        </p>
      )}
      {body}
    </RoleLayout>
  );
}
