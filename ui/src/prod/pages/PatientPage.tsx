import { openingOf, type VisitBundle } from "@telesphoros/backend/storage/bundle";
import { pureCircuits } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { parseRequestCode } from "../../lib/requestCode";
import { type ActionRequest, useAction } from "../action";
import { stepsOf } from "../actionSteps";
import { activityOf } from "../activity";
import { answeredVisit } from "../answers";
import { readUrlOf } from "../chain/read";
import "../clinic/stations.css";
import ActionStatus from "../components/ActionStatus";
import QrScanner from "../components/QrScanner";
import { useHistory } from "../history";
import { type ProdKey, useProdT } from "../i18n";
import { inspectorItems } from "../inspectorItems";
import { defaultPayer, payersFor } from "../PayerChoice";
import { useSavedProver } from "../ProverChoice";
import { downloadText } from "../proofFile";
import { parseQrPayload } from "../qrRouter";
import { hrefOf } from "../router";
import type { Payer, Settings } from "../settings";
import BottomBar from "../shell/BottomBar";
import RoleLayout from "../shell/RoleLayout";
import Sidebar from "../shell/Sidebar";
import { lockRole, useLedger, useVaultEntry } from "../store";
import { studyNameOf } from "../studies";
import ActivityList from "../ui/ActivityList";
import Chip from "../ui/Chip";
import { DetailSection, ViewLayout } from "../ui/DetailPanel";
import Disclosure from "../ui/Disclosure";
import { Icon, IsoIcon } from "../ui/Icon";
import { ItemRow, ItemSection } from "../ui/ItemList";
import PrimaryButton from "../ui/PrimaryButton";
import QrTile from "../ui/QrTile";
import Segmented from "../ui/Segmented";
import StateRing from "../ui/StateRing";
import Timeline from "../ui/Timeline";
import ValidationFooter from "../ui/ValidationFooter";
import { fromHex, toHex } from "../vault";
import { ICONS, useView, viewKey } from "../views";
import {
  commitmentHex,
  decryptCopyWithPassphrase,
  inspectCopy,
  makePatientCard,
  openSealedCopy,
  type PassphraseCopy,
  patientEncPublic,
} from "../visitCopy";
import WalletPanel from "../WalletPanel";
import { currentConnection, subscribeConnection } from "../wallet";

type Received = "added" | "known" | "other patient" | "not a copy" | "wrong passphrase";
type PendingRequest = { readonly code: string; readonly study: string; readonly savedAt: string };

/**
 * The patient's page, which needs no wallet: their card, their visits, their consents, and
 * answering a researcher. Their secret and visit copies stay in this browser, encrypted. On a
 * phone, what happened slides up from the bottom while an action runs, so its stages stay in view,
 * and folds down to one line when it is done: the action's section then says how it went.
 */
export default function PatientPage({ settings }: { settings: Settings }) {
  const { t, lang } = useProdT();
  const connection = useSyncExternalStore(subscribeConnection, currentConnection);
  const readUrl = readUrlOf(settings, connection);
  const {
    ledger,
    error: readError,
    refresh,
    setLedger,
  } = useLedger(readUrl, settings.contractAddress);
  const [secret, setSecret] = useVaultEntry<Uint8Array>("patient/secret");
  const [visits, setVisits] = useVaultEntry<VisitBundle[]>("patient/visits");
  const [pendingRequests, setPendingRequests] =
    useVaultEntry<PendingRequest[]>("patient/pendingRequests");
  const [prover, setProver] = useSavedProver(settings.provers, "patient");
  const consentPayers = payersFor(settings.payers, false);
  const answerPayers = payersFor(settings.payers, true);
  const [consentPayer, setConsentPayer] = useState<Payer>(defaultPayer(consentPayers));
  const [consentUsedPayer, setConsentUsedPayer] = useState<Payer>(defaultPayer(consentPayers));
  const [answerPayer, setAnswerPayer] = useState<Payer>(defaultPayer(answerPayers));
  const consent = useAction("patient");
  const answer = useAction("patient");
  const history = useHistory("patient");
  const [last, setLast] = useState<"consent" | "inline-consent" | "answer" | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const [scanning, setScanning] = useState<"unified" | "clinic" | "visit" | "request" | null>(null);
  const [scanNotice, setScanNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [guestMode, setGuestMode] = useState(false);
  const [pendingSavedNotice, setPendingSavedNotice] = useState(false);
  const [cardClinic, setCardClinic] = useState("");
  const [received, setReceived] = useState<Received | null>(null);
  const [pendingCopy, setPendingCopy] = useState<PassphraseCopy | null>(null);
  const [copyPassphrase, setCopyPassphrase] = useState("");
  const [unlockingCopy, setUnlockingCopy] = useState(false);
  const [code, setCode] = useState("");
  const [visitId, setVisitId] = useState<string | null>(null);

  // The patient's secret is made on this device the first time the page opens.
  useEffect(() => {
    if (secret === null) void setSecret(crypto.getRandomValues(new Uint8Array(32)));
  }, [secret, setSecret]);

  // Guest mode on a shared welcome-desk tablet: lock and clear automatically after 5 minutes idle.
  useEffect(() => {
    if (!guestMode) return;
    const endGuest = () => {
      setCardClinic("");
      setCode("");
      setCopyPassphrase("");
      setPendingCopy(null);
      setScanNotice(null);
      setGuestMode(false);
      lockRole("patient");
    };
    let timer = window.setTimeout(endGuest, 5 * 60_000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(endGuest, 5 * 60_000);
    };
    window.addEventListener("pointerdown", reset);
    window.addEventListener("keydown", reset);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", reset);
      window.removeEventListener("keydown", reset);
    };
  }, [guestMode]);

  const finishGuestSession = () => {
    setCardClinic("");
    setCode("");
    setCopyPassphrase("");
    setPendingCopy(null);
    setScanNotice(null);
    setGuestMode(false);
    lockRole("patient");
  };

  // Each clinic sees a different pseudonym and per-clinic encryption key: unlinkable across clinics.
  const rawClinic = cardClinic.trim().toLowerCase();
  const clinicIdHex = rawClinic.startsWith("tsc1.") ? rawClinic.slice(5) : rawClinic;
  const clinicValid = /^[0-9a-f]{64}$/.test(clinicIdHex);
  const patientCard =
    secret && clinicValid
      ? (() => {
          const clinicBytes = fromHex(clinicIdHex);
          const ref = toHex(pureCircuits.patientRef(secret, clinicBytes));
          return makePatientCard(ref, patientEncPublic(secret, clinicBytes));
        })()
      : null;
  const clinicRegistered =
    clinicValid && !!ledger?.registered.member(pureCircuits.registeredTag(fromHex(clinicIdHex)));

  const acceptBundle = async (bundle: VisitBundle) => {
    // A copy is this patient's if its pseudonym is theirs at the clinic that recorded it.
    const mine = secret && toHex(pureCircuits.patientRef(secret, fromHex(bundle.clinicId)));
    if (bundle.patientRef !== mine) return setReceived("other patient");
    const id = commitmentHex(bundle);
    if ((visits ?? []).some((v) => commitmentHex(v) === id)) return setReceived("known");
    await setVisits([...(visits ?? []), bundle]);
    setReceived("added");
  };

  const receive = async (text: string) => {
    setScanning(null);
    setPendingCopy(null);
    setCopyPassphrase("");
    const inspected = inspectCopy(text.trim());
    if (!inspected) return setReceived("not a copy");
    if (inspected.kind === "plain") {
      await acceptBundle(inspected.bundle);
      return;
    }
    if (inspected.kind === "sealed") {
      const bundle = secret ? openSealedCopy(inspected.envelope, secret) : null;
      if (!bundle) return setReceived("other patient");
      await acceptBundle(bundle);
      return;
    }
    setReceived(null);
    setPendingCopy(inspected.envelope);
  };

  const unlockPendingCopy = async () => {
    if (!pendingCopy) return;
    setUnlockingCopy(true);
    try {
      const bundle = await decryptCopyWithPassphrase(pendingCopy, copyPassphrase.trim());
      if (!bundle) {
        setReceived("wrong passphrase");
        return;
      }
      setPendingCopy(null);
      setCopyPassphrase("");
      await acceptBundle(bundle);
    } finally {
      setUnlockingCopy(false);
    }
  };

  const savedPending = pendingRequests ?? [];

  const savePendingRequest = async (reqCode: string, studyHex: string) => {
    if (savedPending.some((p) => p.code === reqCode)) {
      setPendingSavedNotice(true);
      return;
    }
    const next: PendingRequest[] = [
      ...savedPending,
      { code: reqCode, study: studyHex, savedAt: new Date().toISOString() },
    ];
    await setPendingRequests(next);
    setPendingSavedNotice(true);
  };

  const removePendingRequest = async (reqCode: string) => {
    const next = savedPending.filter((p) => p.code !== reqCode);
    await setPendingRequests(next);
  };

  const handleUnifiedScan = async (text: string) => {
    setScanning(null);
    setScanNotice(null);
    setPendingSavedNotice(false);
    const payload = parseQrPayload(text, "clinic");
    if (payload.kind === "clinic") {
      setCardClinic(payload.clinicId);
      setScanNotice({ ok: true, text: t("patient.scan.routed.clinic") });
      window.location.hash = hrefOf("patient", "card");
      return;
    }
    if (payload.kind === "request") {
      setCode(payload.code);
      setScanNotice({ ok: true, text: t("patient.scan.routed.request") });
      window.location.hash = hrefOf("patient", "requests");
      return;
    }
    if (payload.kind === "visitCopy") {
      await receive(payload.raw);
      setScanNotice({ ok: true, text: t("patient.scan.routed.visit") });
      window.location.hash = hrefOf("patient", "visits");
      return;
    }
    setScanNotice({ ok: false, text: t("patient.scan.unknown") });
  };

  const openFile = async (file: File | undefined) => {
    if (file) await receive(await file.text());
  };

  const needsWallet = (p: Payer) => (p === "own" || prover === "wallet") && !connection;
  const ctx = (payer: Payer) => (readUrl ? { settings, connection, prover, readUrl, payer } : null);

  const toggleConsent = async (
    study: Uint8Array,
    active: boolean,
    payer: Payer = consentPayer,
    source: "consent" | "inline-consent" = "consent",
  ) => {
    const c = ctx(payer);
    if (!secret || !c) return;
    const tag = pureCircuits.consentTag(secret, study);
    const request: ActionRequest = {
      circuit: active ? "revokeConsent" : "grantConsent",
      args: [study],
      privateState: { secretKey: secret, visit: null },
      landing: { kind: "consent", tag: toHex(tag), present: !active },
      subject: studyNameOf(study),
    };
    setConsentUsedPayer(payer);
    setLast(source);
    setSheetOpen(true);
    const done = await consent.run(request, c);
    setSheetOpen(false);
    if (done) {
      if (done.ledger) setLedger(done.ledger);
      refresh();
    }
  };

  const request = parseRequestCode(code);
  const askedStudy = request ? fromHex(request.study) : null;
  const asked =
    askedStudy && ledger?.studies.member(askedStudy) ? ledger.studies.lookup(askedStudy) : null;
  const requestKey =
    request && askedStudy
      ? pureCircuits.requestKey(fromHex(request.requestSecret), askedStudy)
      : null;
  const requestOnLedger = !!(requestKey && ledger?.requests.member(requestKey));
  const requestAlreadyAnswered = !!(requestKey && ledger?.answers.member(requestKey));
  const hasConsent = !!(
    secret &&
    askedStudy &&
    ledger?.consents.member(pureCircuits.consentTag(secret, askedStudy))
  );
  const inlineConsentPayer: Payer =
    answerPayer === "researcher" ? defaultPayer(consentPayers) : answerPayer;
  const myVisits = visits ?? [];
  // Once the patient answered for the study, every answer for it must use the same visit.
  const pinned =
    secret && askedStudy ? answeredVisit(ledger, secret, askedStudy, myVisits) : undefined;
  const chosen =
    pinned ?? myVisits.find((v) => commitmentHex(v) === visitId) ?? myVisits[myVisits.length - 1];

  const sendAnswer = async () => {
    const c = ctx(answerPayer);
    if (!secret || !request || !askedStudy || !chosen || !c) return;
    const requestSecret = fromHex(request.requestSecret);
    const key = pureCircuits.requestKey(requestSecret, askedStudy);
    setLast("answer");
    setSheetOpen(true);
    const done = await answer.run(
      {
        circuit: "proveEligibility",
        args: [requestSecret, askedStudy],
        privateState: { secretKey: secret, visit: openingOf(chosen) },
        landing: { kind: "answer", key: toHex(key) },
        subject: studyNameOf(askedStudy),
      },
      c,
    );
    setSheetOpen(false);
    if (done?.proofFile) {
      downloadText(JSON.stringify(done.proofFile), `answer-${request.study.slice(0, 8)}.json`);
    }
    if (done) {
      const normalizedCode = `tsr1.${request.study}.${request.requestSecret}`;
      if (savedPending.some((p) => p.code === normalizedCode)) {
        await removePendingRequest(normalizedCode);
      }
      if (done.ledger) setLedger(done.ledger);
      refresh();
    }
  };

  const studies = ledger ? [...ledger.studies] : [];
  const current =
    last === "consent" || last === "inline-consent" ? consent : last === "answer" ? answer : null;
  const steps = current
    ? stepsOf(current, { prover, payer: last === "answer" ? answerPayer : consentUsedPayer }, t)
    : null;
  const busy = consent.busy || answer.busy;
  const view = useView("patient");
  const consented = secret
    ? studies.filter(([id]) => ledger?.consents.member(pureCircuits.consentTag(secret, id))).length
    : 0;

  const payerOptions = (offered: readonly Payer[]) =>
    offered.map((p) => ({ value: p, label: t(`payer.${p}`), hint: t(`payer.${p}.hint`) }));

  const visitRows =
    myVisits.length === 0 ? (
      <p className="muted">{t("patient.visits.none")}</p>
    ) : (
      <div data-testid="patient-visits">
        <ItemSection title={t("patient.visits.title")} count={myVisits.length}>
          {[...myVisits].reverse().map((v) => {
            const id = commitmentHex(v);
            const onLedger = ledger?.visits.findPathForLeaf(fromHex(id)) !== undefined;
            return (
              <ItemRow
                key={id}
                testId="visit-row"
                state={ledger ? (onLedger ? "done" : "failed") : "todo"}
                title={t("patient.visits.item", {
                  date: v.visit.visitDate,
                  clinic: v.visit.clinic,
                  glucose: v.visit.labs.glucose,
                })}
                stateText={
                  ledger
                    ? onLedger
                      ? t("patient.visits.onLedger")
                      : t("patient.visits.notOnLedger")
                    : "…"
                }
                end={ledger && onLedger ? <Chip kind="ledger">{t("ui.onLedger")}</Chip> : undefined}
              />
            );
          })}
        </ItemSection>
      </div>
    );

  // While an action runs or after it: its stages and what it did. On a phone this is a sheet that
  // slides up from the bottom, so the stages stay in view during a long proof.
  const panel =
    steps &&
    ((view === "consents" && last === "consent") ||
      (view === "requests" && (last === "answer" || last === "inline-consent"))) ? (
      <aside
        className={`detail-panel workspace__result sheet${sheetOpen ? "" : " sheet--closed"}`}
        aria-label={t("steps.label")}
        data-testid="result-panel"
      >
        <button
          type="button"
          className="sheet__handle"
          aria-expanded={sheetOpen}
          onClick={() => setSheetOpen((o) => !o)}
        >
          {sheetOpen ? t("sheet.hide") : t("sheet.show")}
        </button>
        <DetailSection title={t("ui.timeline")}>
          <Timeline steps={steps} label={t("steps.label")} announce={false} />
        </DetailSection>
        {current && <ActionStatus {...current} network={settings.networkId} />}
        {current?.result && (
          <Disclosure
            publicItems={inspectorItems(current.result.disclosure.public, t)}
            privateItems={inspectorItems(current.result.disclosure.private, t)}
            transaction={{
              id: current.result.txId,
              bytes: current.result.bytes,
              hex: current.result.provenHex,
            }}
          />
        )}
      </aside>
    ) : null;

  let body: ReactNode;
  if (view === "card") {
    body = secret && (
      <section className="section" aria-labelledby="card-heading">
        <h2 id="card-heading" className="visually-hidden">
          {t("patient.card.title")}
        </h2>
        {scanning === "clinic" ? (
          <QrScanner
            onText={(text) => {
              setScanning(null);
              setCardClinic(text.trim());
            }}
            onCancel={() => setScanning(null)}
          />
        ) : (
          <div className="field">
            <label htmlFor="card-clinic">{t("patient.card.clinic")}</label>
            <input
              id="card-clinic"
              className="input--wide"
              autoComplete="off"
              spellCheck={false}
              value={cardClinic}
              onChange={(e) => setCardClinic(e.target.value)}
            />
          </div>
        )}
        {clinicIdHex !== "" && !clinicValid && (
          <p className="status status--error" role="alert">
            {t("patient.card.clinicInvalid")}
          </p>
        )}
        {clinicValid && ledger && !clinicRegistered && (
          <p className="status status--error" role="alert">
            {t("patient.card.notRegistered")}
          </p>
        )}
        {patientCard && (
          <QrTile
            value={patientCard}
            label={t("patient.card.qrLabel")}
            caption={t("patient.card.hint")}
            textTestId="patient-ref"
          />
        )}
      </section>
    );
  } else if (view === "visits") {
    body = (
      <>
        <section className="section" aria-labelledby="receive-heading">
          <h2 id="receive-heading" className="heading">
            {t("patient.receive.title")}
          </h2>
          <p className="hint">{t("patient.receive.hint")}</p>
          {scanning === "visit" ? (
            <QrScanner onText={(text) => void receive(text)} onCancel={() => setScanning(null)} />
          ) : (
            <p className="actions-row">
              <button type="button" className="bracketed" onClick={() => setScanning("visit")}>
                {t("patient.receive.scan")}
              </button>
              <label className="bracketed">
                {t("patient.receive.file")}
                <input
                  type="file"
                  accept="application/json,.json"
                  className="visually-hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    void openFile(file);
                  }}
                />
              </label>
            </p>
          )}
          {pendingCopy && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void unlockPendingCopy();
              }}
            >
              <p className="hint">{t("patient.receive.passphraseHint")}</p>
              <div className="field">
                <label htmlFor="receive-passphrase">{t("patient.receive.passphrase")}</label>
                <input
                  id="receive-passphrase"
                  className="input--wide"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={copyPassphrase}
                  onChange={(e) => setCopyPassphrase(e.target.value)}
                />
              </div>
              <button
                type="submit"
                className="bracketed"
                disabled={unlockingCopy || copyPassphrase.trim() === ""}
              >
                {unlockingCopy ? t("patient.receive.unlocking") : t("patient.receive.unlock")}
              </button>
            </form>
          )}
          {received && (
            <p
              className={
                received === "added" || received === "known" ? "status" : "status status--error"
              }
              role={received === "added" || received === "known" ? "status" : "alert"}
              data-testid="received"
            >
              {t(`patient.received.${received}`)}
            </p>
          )}
          {myVisits.length > 0 && savedPending.length > 0 && (
            <div className="pending-banner" role="status" data-testid="pending-ready-banner">
              <span>{t("patient.pending.banner", { count: savedPending.length })}</span>
              <button
                type="button"
                className="button button--primary"
                data-testid="pending-answer-now"
                onClick={() => {
                  const first = savedPending[0];
                  if (first) setCode(first.code);
                  window.location.hash = hrefOf("patient", "requests");
                }}
              >
                {t("patient.pending.answerNow")}
              </button>
            </div>
          )}
        </section>

        {visitRows}
      </>
    );
  } else if (view === "consents") {
    body = (
      <ViewLayout centered panel={panel}>
        {secret && (
          <section className="section" aria-labelledby="consents-heading">
            <h2 id="consents-heading" className="heading">
              {t("patient.consents.title")}
            </h2>
            <p className="hint">{t("patient.consents.hint")}</p>
            {settings.provers.length > 1 && (
              <Segmented
                name="patient-prover"
                label={t("prover.legend")}
                value={prover}
                onChange={setProver}
                options={settings.provers.map((p) => ({
                  value: p,
                  label: t(`prover.${p}`),
                  hint: t(`prover.${p}.hint`),
                  disabled: p === "wallet" && !connection,
                }))}
              />
            )}
            {consentPayers.length > 1 && (
              <Segmented
                name="consent-payer"
                label={t("payer.legend")}
                value={consentPayer}
                onChange={setConsentPayer}
                options={payerOptions(consentPayers)}
              />
            )}
            {consentPayer === "own" && (
              <p className="notice" role="note" data-testid="own-wallet-warning">
                {t("payer.own.warning")}
              </p>
            )}
            {needsWallet(consentPayer) && <WalletPanel networkId={settings.networkId} />}
            {studies.length === 0 ? (
              <p className="muted">{t("admin.studies.none")}</p>
            ) : (
              <ul className="consent-grid" data-testid="patient-consents">
                {studies.map(([id, study]) => {
                  const active =
                    ledger?.consents.member(pureCircuits.consentTag(secret, id)) ?? false;
                  const answered = history.filter(
                    (e) =>
                      e.circuit === "proveEligibility" &&
                      e.status !== "failed" &&
                      e.subject === studyNameOf(id),
                  ).length;
                  return (
                    <li key={toHex(id)} className="consent-grid__row">
                      <StateRing state={active ? "done" : "todo"} />
                      <span className="consent-grid__study">
                        <strong>{studyNameOf(id)}</strong>
                        <span className="muted">
                          {t("admin.studies.rule", { threshold: String(study.glucoseThreshold) })}.{" "}
                          {active ? t("patient.consents.given") : t("patient.consents.notGiven")}
                        </span>
                      </span>
                      <Chip kind="box" title={t("patient.consents.answers")}>
                        {String(answered)}
                      </Chip>
                      <button
                        type="button"
                        className={active ? "bracketed" : "button button--primary"}
                        disabled={busy || needsWallet(consentPayer)}
                        onClick={() => void toggleConsent(id, active)}
                      >
                        {active ? t("patient.consents.withdraw") : t("patient.consents.agree")}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {!panel && <ActionStatus {...consent} network={settings.networkId} />}
          </section>
        )}
      </ViewLayout>
    );
  } else if (view === "requests") {
    const answerControls = request && askedStudy && (
      <>
        {pinned && (
          <p className="notice" role="note" data-testid="pinned-visit">
            {t("patient.answer.pinned", {
              date: pinned.visit.visitDate,
              clinic: pinned.visit.clinic,
            })}
          </p>
        )}
        {!pinned && myVisits.length > 1 && (
          <Segmented
            name="answer-visit"
            label={t("patient.answer.whichVisit")}
            value={commitmentHex(chosen ?? (myVisits[0] as VisitBundle))}
            onChange={setVisitId}
            options={myVisits.map((v) => ({
              value: commitmentHex(v),
              label: t("patient.answer.visitOn", {
                date: v.visit.visitDate,
                clinic: v.visit.clinic,
              }),
            }))}
          />
        )}
        {settings.provers.length > 1 && (
          <Segmented
            name="answer-prover"
            label={t("prover.legend")}
            value={prover}
            onChange={setProver}
            options={settings.provers.map((p) => ({
              value: p,
              label: t(`prover.${p}`),
              hint: t(`prover.${p}.hint`),
              disabled: p === "wallet" && !connection,
            }))}
          />
        )}
        {answerPayers.length > 1 && (
          <Segmented
            name="answer-payer"
            label={t("payer.legend")}
            value={answerPayer}
            onChange={setAnswerPayer}
            options={payerOptions(answerPayers)}
          />
        )}
        {answerPayer === "own" && (
          <p className="notice" role="note" data-testid="own-wallet-warning">
            {t("payer.own.warning")}
          </p>
        )}
        {answerPayer === "researcher" && <p className="hint">{t("payer.researcher.how")}</p>}
        {(needsWallet(answerPayer) ||
          (!hasConsent && (!ledger || Boolean(asked)) && needsWallet(inlineConsentPayer))) && (
          <WalletPanel networkId={settings.networkId} />
        )}
        {!hasConsent && (!ledger || Boolean(asked)) && (
          <div className="notice notice--form" role="note" data-testid="inline-consent">
            <p>{t("patient.answer.consentPrompt", { study: studyNameOf(askedStudy) })}</p>
            {answerPayer === "researcher" && (
              <p className="hint">
                {t(
                  inlineConsentPayer === "hrdf"
                    ? "patient.answer.consentPayerHrdf"
                    : "patient.answer.consentPayerOwn",
                )}
              </p>
            )}
            <button
              type="button"
              className="button button--primary"
              disabled={busy || !asked || needsWallet(inlineConsentPayer)}
              onClick={() =>
                void toggleConsent(askedStudy, false, inlineConsentPayer, "inline-consent")
              }
            >
              {t("patient.answer.consentAction", { study: studyNameOf(askedStudy) })}
            </button>
          </div>
        )}
        {ledger && requestAlreadyAnswered && (
          <p className="status status--error" role="alert" data-testid="request-already-answered">
            {t("patient.answer.alreadyAnswered")}
          </p>
        )}
        {ledger && !requestOnLedger && !requestAlreadyAnswered && (
          <p className="notice" role="note" data-testid="request-not-on-ledger">
            {t("patient.answer.requestNotOnLedger")}
          </p>
        )}
        <ValidationFooter
          ok={hasConsent && myVisits.length > 0 && !requestAlreadyAnswered}
          text={
            requestAlreadyAnswered
              ? t("patient.answer.alreadyAnswered")
              : !hasConsent
                ? t("patient.answer.needConsent")
                : myVisits.length === 0
                  ? t("patient.answer.needVisit")
                  : t("patient.answer.ready")
          }
        />
        <PrimaryButton
          disabled={
            busy || myVisits.length === 0 || requestAlreadyAnswered || needsWallet(answerPayer)
          }
          onPress={() => void sendAnswer()}
        >
          {t("patient.answer.send")}
        </PrimaryButton>
      </>
    );

    const answerSection = secret && (
      <section className="section compose" aria-labelledby="answer-heading">
        <h2 id="answer-heading" className="visually-hidden">
          {t("patient.answer.title")}
        </h2>
        {scanning === "request" ? (
          <QrScanner
            onText={(text) => {
              setScanning(null);
              setCode(text.trim());
            }}
            onCancel={() => setScanning(null)}
          />
        ) : (
          <div className="field">
            <label htmlFor="request-code">{t("patient.answer.code")}</label>
            <input
              id="request-code"
              className="input--wide"
              autoComplete="off"
              spellCheck={false}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
        )}
        {code.trim() !== "" && !request && (
          <p className="status status--error" role="alert">
            {t("patient.answer.notACode")}
          </p>
        )}
        {request && askedStudy && (
          <>
            <div className="patient-study-bar" data-testid="asked">
              <strong>
                <span className="visually-hidden">
                  {t("patient.answer.asking", { study: "" })}{" "}
                </span>
                {studyNameOf(askedStudy)}
              </strong>
              {asked && (
                <Chip kind="box">
                  {t("admin.studies.rule", { threshold: String(asked.glucoseThreshold) })}
                </Chip>
              )}
            </div>
            <p className="notice" role="note">
              {t("patient.answer.learns")}
            </p>
            {myVisits.length === 0 ? (
              <>
                <div className="patient-pending-box" role="note" data-testid="pending-save-box">
                  <p>{t("patient.pending.hint")}</p>
                  <button
                    type="button"
                    className="button button--primary"
                    data-testid="save-pending-request"
                    disabled={requestAlreadyAnswered}
                    onClick={() =>
                      void savePendingRequest(
                        `tsr1.${request.study}.${request.requestSecret}`,
                        request.study,
                      )
                    }
                  >
                    {t("patient.pending.save")}
                  </button>
                  {pendingSavedNotice && (
                    <p className="status" role="status" data-testid="pending-saved-status">
                      {t("patient.pending.saved")}
                    </p>
                  )}
                </div>
                <details className="patient-more" data-testid="patient-more-options">
                  <summary>{t("patient.pending.moreOptions")}</summary>
                  <div className="patient-more__body">{answerControls}</div>
                </details>
              </>
            ) : (
              answerControls
            )}
            {answer.result?.proofFile && (
              <p>
                <button
                  type="button"
                  className="bracketed"
                  onClick={() =>
                    answer.result?.proofFile &&
                    downloadText(
                      JSON.stringify(answer.result.proofFile),
                      `answer-${request.study.slice(0, 8)}.json`,
                    )
                  }
                >
                  {t("patient.answer.downloadAgain")}
                </button>
              </p>
            )}
          </>
        )}
        {!panel &&
          (last === "inline-consent" ? (
            <ActionStatus {...consent} network={settings.networkId} />
          ) : (
            <ActionStatus {...answer} network={settings.networkId} />
          ))}
      </section>
    );

    const pendingSection = savedPending.length > 0 && (
      <section className="section" aria-labelledby="pending-requests-heading">
        <h2 id="pending-requests-heading" className="heading-sm">
          {t("patient.pending.title")}
        </h2>
        <ul className="item-list" data-testid="pending-requests-list">
          {savedPending.map((p) => (
            <ItemRow
              key={p.code}
              testId="pending-request-row"
              state={myVisits.length > 0 ? "partial" : "todo"}
              title={studyNameOf(fromHex(p.study))}
              stateText={t("patient.pending.title")}
              onSelect={() => setCode(p.code)}
              chips={<Chip mono>{`${p.code.slice(0, 10)}…`}</Chip>}
              end={
                <button
                  type="button"
                  className="link-button"
                  onClick={() => void removePendingRequest(p.code)}
                >
                  {t("patient.pending.remove")}
                </button>
              }
            />
          ))}
        </ul>
      </section>
    );

    body =
      savedPending.length > 0 ? (
        <div className="split-grid">
          <div className="split-col">{answerSection}</div>
          <div className="split-col">
            {panel}
            {pendingSection}
          </div>
        </div>
      ) : (
        <ViewLayout centered panel={panel}>
          {answerSection}
        </ViewLayout>
      );
  } else {
    body = (
      <ActivityList
        title={t("activity.title")}
        empty={t("activity.none")}
        items={history.map((e) =>
          activityOf(
            e,
            t,
            (entry) => {
              const payer = entry.payer ?? "hrdf";
              const c = ctx(payer);
              if (!c) return;
              const runner = entry.circuit === "proveEligibility" ? answer : consent;
              if (entry.circuit !== "proveEligibility") setConsentUsedPayer(payer);
              setLast(entry.circuit === "proveEligibility" ? "answer" : "consent");
              setSheetOpen(true);
              void runner.retry(entry, c).then(() => {
                setSheetOpen(false);
                refresh();
              });
            },
            lang,
          ),
        )}
      />
    );
  }

  // The card says what the page is; the other views' sections say what each does.
  const LEDES: Partial<Record<typeof view, ProdKey>> = {
    card: "patient.lede",
    activity: "activity.lede",
  };

  return (
    <RoleLayout
      sidebar={
        <Sidebar
          party="patient"
          counts={{
            visits: myVisits.length,
            consents: consented,
            ...(savedPending.length > 0 ? { requests: savedPending.length } : {}),
            activity: history.length,
          }}
          studies={studies.map(([id]) => ({ id: toHex(id), name: studyNameOf(id) }))}
        />
      }
      bottomBar={<BottomBar party="patient" />}
    >
      <div className="patient-page">
        {guestMode && (
          <section
            className="guest-banner"
            aria-label={t("patient.guest.start")}
            data-testid="patient-guest-banner"
          >
            <span className="guest-banner__text">{t("patient.guest.bannerShort")}</span>
            <button
              type="button"
              className="button button--primary"
              data-testid="patient-guest-done"
              onClick={finishGuestSession}
            >
              {t("patient.guest.doneShort")}
            </button>
          </section>
        )}
        <header className="patient-head">
          <h1 className="patient-head__title">
            <span className="view-head__badge" aria-hidden="true">
              {view === "activity" ? (
                <Icon name="activity" />
              ) : (
                <IsoIcon name={ICONS.patient[view]} />
              )}
            </span>
            {t(viewKey("patient", view))}
          </h1>
          {secret && (
            <button
              type="button"
              className="patient-scan-bar__btn"
              data-testid="patient-unified-scan"
              onClick={() => {
                setScanNotice(null);
                setScanning((s) => (s === "unified" ? null : "unified"));
              }}
            >
              {t("patient.scan.button")}
            </button>
          )}
        </header>
        <div className="patient-subrow">
          <span className="patient-subrow__text">{LEDES[view] ? t(LEDES[view]) : ""}</span>
          {secret && !guestMode && (
            <button
              type="button"
              className="link-button"
              data-testid="patient-guest-toggle"
              onClick={() => setGuestMode(true)}
            >
              {t("patient.guest.short")}
            </button>
          )}
        </div>
        {scanning === "unified" && (
          <section className="station-card" aria-label={t("patient.scan.title")}>
            <QrScanner
              onText={(text) => void handleUnifiedScan(text)}
              onCancel={() => setScanning(null)}
            />
          </section>
        )}
        {scanNotice && (
          <p
            className={scanNotice.ok ? "status" : "status status--error"}
            role={scanNotice.ok ? "status" : "alert"}
            data-testid="patient-scan-notice"
          >
            {scanNotice.text}
          </p>
        )}
        {!readUrl && view !== "card" && (
          <p className="status status--error" role="alert">
            {t("patient.noReader")}
          </p>
        )}
        {readError && view !== "card" && (
          <p
            className={readError.startsWith("unreachable") ? "status" : "status status--error"}
            role={readError.startsWith("unreachable") ? "status" : "alert"}
          >
            {readError.startsWith("unreachable")
              ? t("patient.offlineHint")
              : t("action.indexer", { detail: readError })}
          </p>
        )}
        {body}
      </div>
    </RoleLayout>
  );
}
