import { parseProven, refuseToPay } from "@telesphoros/backend/hrdf/refuse";
import { pureCircuits } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { type ActionFailure, failureOf, storedFailure, useAction } from "../action";
import { stepsOf } from "../actionSteps";
import { activityOf, timeOf } from "../activity";
import { type AnswerStatus, answerStatus } from "../answers";
import { payWithHrdf } from "../chain/hrdf";
import { payWithWallet } from "../chain/pay";
import { readUrlOf, waitForLedger } from "../chain/read";
import ActionStatus, { useFailureText } from "../components/ActionStatus";
import { addHistory, newHistoryId, useHistory } from "../history";
import { type ProdKey, useProdT } from "../i18n";
import { inspectorItems } from "../inspectorItems";
import { useSavedPayer } from "../PayerChoice";
import { useSavedProver } from "../ProverChoice";
import { downloadText, readProofFile } from "../proofFile";
import { encryptRequestPack, makeRequestPack } from "../requestPack";
import {
  buildResearcherExport,
  EXPORT_FORMATS,
  type ExportAnswerRow,
  type ExportFormat,
  type ExportScope,
  filterExportRows,
} from "../researcherExport";
import type { Payer, Settings } from "../settings";
import RoleLayout from "../shell/RoleLayout";
import Sidebar from "../shell/Sidebar";
import { shortAddress } from "../shell/WalletChip";
import { useLedger, useVaultEntry } from "../store";
import { studyNameOf } from "../studies";
import ActivityList from "../ui/ActivityList";
import Chip from "../ui/Chip";
import CopyButton from "../ui/CopyButton";
import { DetailPanel, DetailSection, PropertyTiles, ViewLayout } from "../ui/DetailPanel";
import Disclosure from "../ui/Disclosure";
import DropZone from "../ui/DropZone";
import FieldRows from "../ui/FieldRows";
import { Icon, IsoIcon } from "../ui/Icon";
import { ItemRow, ItemSection, ViewHead } from "../ui/ItemList";
import PrimaryButton from "../ui/PrimaryButton";
import QrTile from "../ui/QrTile";
import Segmented from "../ui/Segmented";
import type { RingState } from "../ui/StateRing";
import StatusPill from "../ui/StatusPill";
import type { Step } from "../ui/Stepper";
import Timeline from "../ui/Timeline";
import ValidationFooter from "../ui/ValidationFooter";
import { fromHex, MIN_PASSPHRASE, toHex } from "../vault";
import { ICONS, useView, viewKey } from "../views";
import { generatePassphrase } from "../visitCopy";
import WalletPanel, { ReconnectWalletButton } from "../WalletPanel";
import { currentConnection, subscribeConnection } from "../wallet";

/** A request this researcher made, kept in its vault: only the hash of the secret is ever public. */
type Request = { readonly study: string; readonly requestSecret: string; readonly at: string };

/** An answer's state as a ring: yes ticked, no crossed, waiting empty. */
const RING: Record<AnswerStatus, RingState> = {
  unopened: "failed",
  yes: "done",
  no: "failed",
  waiting: "todo",
  "other study": "failed",
};

export const requestCodeOf = (r: Pick<Request, "study" | "requestSecret">) =>
  `tsr1.${r.study}.${r.requestSecret}`;

type PayStage = "paying" | "confirming";

/** The key a request is opened and answered under: only it is public. */
const keyOf = (r: Pick<Request, "study" | "requestSecret">) =>
  pureCircuits.requestKey(fromHex(r.requestSecret), fromHex(r.study));

/**
 * FIU's researcher: once HRDF approved their ID, opens requests on the ledger, reads the answers
 * through their wallet, and pays for patients' proof files. They never learn a patient's name, values, record or clinic.
 */
export default function ResearcherPage({ settings }: { settings: Settings }) {
  const { t, lang } = useProdT();
  const failureText = useFailureText();
  const connection = useSyncExternalStore(subscribeConnection, currentConnection);
  const hrdfPayerAvailable = settings.payers.includes("hrdf") && Boolean(settings.hrdfService);
  const researcherPayers: readonly Payer[] = hrdfPayerAvailable ? ["own", "hrdf"] : ["own"];
  const [payer, setPayer] = useSavedPayer(
    researcherPayers,
    "researcher",
    connection ? "own" : hrdfPayerAvailable ? "hrdf" : "own",
  );
  const readUrl = connection || hrdfPayerAvailable ? readUrlOf(settings, connection) : null;
  const {
    ledger,
    error: readError,
    refresh,
    setLedger,
  } = useLedger(readUrl, settings.contractAddress);
  const [requests, setRequests] = useVaultEntry<Request[]>("researcher/requests");
  const [secret, setSecret] = useVaultEntry<Uint8Array>("researcher/secret");
  const [prover, setProver] = useSavedProver(settings.provers, "researcher");
  const action = useAction("researcher");
  const history = useHistory("researcher");
  const [study, setStudy] = useState("");
  const [batchCount, setBatchCount] = useState(1);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(
    null,
  );
  const [packNotice, setPackNotice] = useState<string | null>(null);
  const [packPassphrase, setPackPassphrase] = useState("");
  const [packEncrypting, setPackEncrypting] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>("csv");
  const [exportScope, setExportScope] = useState<ExportScope>("all");
  const [exportStudy, setExportStudy] = useState<string>("all");
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [latest, setLatest] = useState<Request | null>(null);

  const [fileCheck, setFileCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [filePayer, setFilePayer] = useState<Payer>("own");
  const [stage, setStage] = useState<PayStage | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [failure, setFailure] = useState<ActionFailure | null>(null);
  const [paid, setPaid] = useState<{ txId: string; ms: number } | null>(null);
  const view = useView("researcher");
  const [selected, setSelected] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);

  const studies = ledger ? [...ledger.studies] : [];
  const researcherId = secret ? pureCircuits.researcherId(secret) : null;
  const approved = !!(researcherId && ledger?.researchers.findPathForLeaf(researcherId));
  const needsWallet = payer === "own" && !connection;
  const ctx = (overridePayer?: Payer) => {
    const chosenPayer = overridePayer ?? payer;
    if (!readUrl) return null;
    if (chosenPayer === "own" && !connection) return null;
    return { settings, connection, prover, readUrl, payer: chosenPayer };
  };

  /** Opens `r` on the ledger; its code is shown once it is there. */
  const open = async (r: Request): Promise<boolean> => {
    const c = ctx();
    if (!c || !secret) return false;
    setLatest(null);
    const done = await action.run(
      {
        circuit: "openRequest",
        args: [keyOf(r)],
        privateState: { secretKey: secret, visit: null },
        landing: { kind: "request", key: toHex(keyOf(r)) },
        subject: studyNameOf(fromHex(r.study)),
        requestSecret: fromHex(r.requestSecret),
      },
      c,
    );
    if (done) {
      // The ledger the action waited for already shows the request open: no flicker of
      // "not opened" before the next read.
      if (done.ledger) setLedger(done.ledger);
      setLatest(r);
      return true;
    }
    return false;
  };

  const newRequest = async () => {
    if (!/^[0-9a-f]{64}$/.test(study)) return;
    setPanelOpen(true);
    setPackNotice(null);
    const total = Math.max(1, Math.min(20, batchCount));
    let currentList = [...(requests ?? [])];
    for (let i = 0; i < total; i++) {
      if (total > 1) setBatchProgress({ current: i + 1, total });
      const r: Request = {
        study,
        requestSecret: toHex(crypto.getRandomValues(new Uint8Array(32))),
        at: new Date().toISOString(),
      };
      // The previous code goes away first, then the request is kept before it is opened, so a
      // request whose payment fails can be opened again.
      setLatest(null);
      currentList = [...currentList, r];
      await setRequests(currentList);
      if (!(await open(r))) break;
    }
    setBatchProgress(null);
  };

  const exportRequestPack = async (targetStudy: string) => {
    setPackNotice(null);
    const studyWaiting = rows.filter(
      (row) => row.r.study === targetStudy && row.status === "waiting",
    );
    if (studyWaiting.length === 0) {
      setPackNotice(t("researcher.pack.none"));
      return;
    }
    const pass = packPassphrase.trim();
    if (pass !== "" && pass.length < MIN_PASSPHRASE) {
      setPackNotice(t("researcher.pack.passphraseWeak", { min: MIN_PASSPHRASE }));
      return;
    }
    const name = studyNameOf(fromHex(targetStudy));
    const pack = makeRequestPack({
      study: targetStudy,
      studyName: name,
      codes: studyWaiting.map((row) => requestCodeOf(row.r)),
    });
    if (pass !== "") {
      setPackEncrypting(true);
      try {
        const encrypted = await encryptRequestPack(pack, pass);
        downloadText(`${encrypted}\n`, `request-pack-${targetStudy.slice(0, 8)}.enc.json`);
        setPackNotice(t("researcher.pack.exportedEncrypted", { count: pack.codes.length }));
      } finally {
        setPackEncrypting(false);
      }
      return;
    }
    downloadText(
      `${JSON.stringify(pack, null, 2)}\n`,
      `request-pack-${targetStudy.slice(0, 8)}.json`,
    );
    setPackNotice(t("researcher.pack.exportedPlain", { count: pack.codes.length }));
  };

  const payFile = async (file: File) => {
    setFileProblem(null);
    setFileCheck(null);
    setFailure(null);
    setPaid(null);
    setStage(null);
    if (!readUrl) return;
    if (payer === "own" && !connection) return;
    if (payer === "hrdf" && !settings.hrdfService) return;
    setFilePayer(payer);
    const text = await file.text();
    const proof = readProofFile(text);
    if (!proof) return setFileProblem(t("researcher.file.notAFile"));
    if (proof.network !== settings.networkId || proof.contract !== settings.contractAddress) {
      return setFileProblem(t("researcher.file.otherContract"));
    }
    const tx = parseProven(proof.tx);
    const why = tx
      ? refuseToPay(tx, settings.contractAddress, ["proveEligibility"])
      : "not a transaction";
    if (why) return setFileProblem(t("researcher.file.notAnAnswer", { why }));
    setFileCheck({
      ok: true,
      text: t("researcher.file.valid", { kb: Math.max(1, Math.round(proof.tx.length / 2 / 1024)) }),
    });
    const before = ledger?.answers.size() ?? 0n;
    const at = new Date().toISOString();
    const t0 = performance.now();
    try {
      setStage("paying");
      setStartedAt(Date.now());
      const txId =
        payer === "hrdf"
          ? await payWithHrdf(settings.hrdfService as string, proof.tx)
          : await payWithWallet(connection as NonNullable<typeof connection>, proof.tx);
      setStage("confirming");
      setStartedAt(Date.now());
      setLedger(
        await waitForLedger(readUrl, settings.contractAddress, (l) => l.answers.size() > before),
      );
      const ms = performance.now() - t0;
      setPaid({ txId, ms });
      await addHistory("researcher", {
        id: newHistoryId(),
        circuit: "payProofFile",
        subject: "",
        at,
        status: "landed",
        txId,
        prover: null,
        payer,
        ms: { paying: ms },
        bytes: proof.tx.length / 2,
      });
    } catch (err) {
      const f = failureOf(err);
      setFailure(f);
      await addHistory("researcher", {
        id: newHistoryId(),
        circuit: "payProofFile",
        subject: "",
        at,
        status: "failed",
        txId: null,
        prover: null,
        payer,
        ms: {},
        bytes: proof.tx.length / 2,
        failure: storedFailure(f),
      });
    } finally {
      setStage(null);
    }
  };

  const paySteps: Step[] | null =
    fileCheck || stage || paid || failure
      ? [
          {
            key: "checked",
            label: t("researcher.steps.checked"),
            state: fileCheck ? "done" : "todo",
          },
          {
            key: "paying",
            label: t("steps.paying"),
            detail: t(filePayer === "hrdf" ? "steps.by.hrdf" : "steps.by.own"),
            state:
              stage === "paying"
                ? "active"
                : failure && !paid
                  ? "failed"
                  : paid || stage === "confirming"
                    ? "done"
                    : "todo",
            ...(stage === "paying" && startedAt ? { startedAt } : {}),
          },
          {
            key: "confirming",
            label: t("steps.confirming"),
            detail: t("steps.by.block"),
            state: stage === "confirming" ? "active" : paid ? "done" : "todo",
            ...(stage === "confirming" && startedAt ? { startedAt } : {}),
          },
        ]
      : null;

  const steps = stepsOf(action, { prover, payer }, t);
  const mine = requests ?? [];
  const rows = mine.map((r) => ({ r, ...answerStatus(ledger, r) }));
  const totals = new Map<
    string,
    { yes: number; no: number; waiting: number; people: Set<string> }
  >();
  for (const row of rows) {
    const tally = totals.get(row.r.study) ?? {
      yes: 0,
      no: 0,
      waiting: 0,
      people: new Set<string>(),
    };
    if (row.status === "yes") tally.yes++;
    else if (row.status === "no") tally.no++;
    else if (row.status === "waiting") tally.waiting++;
    // An answer for another study isn't counted: it says nothing about this one.
    if (row.participant) tally.people.add(row.participant);
    totals.set(row.r.study, tally);
  }

  const answered = rows.filter((row) => row.status === "yes" || row.status === "no").length;
  const waiting = rows.filter((row) => row.status === "waiting" || row.status === "unopened");
  const byStudy = new Map<string, typeof rows>();
  for (const row of [...rows].reverse()) {
    byStudy.set(row.r.study, [...(byStudy.get(row.r.study) ?? []), row]);
  }
  const thresholdByStudy = new Map<string, number>(
    studies.map(([id, s]) => [toHex(id), Number(s.glucoseThreshold)]),
  );

  const exportAnswers = () => {
    setExportNotice(null);
    const allRows: ExportAnswerRow[] = rows.map((row) => ({
      studyId: row.r.study,
      studyName: studyNameOf(fromHex(row.r.study)),
      glucoseThreshold: thresholdByStudy.get(row.r.study) ?? null,
      requestKey: toHex(keyOf(row.r)),
      status: row.status,
      eligible: row.status === "yes" ? true : row.status === "no" ? false : null,
      participant: row.participant,
      openedAt: row.r.at,
    }));
    const studyFilter = exportStudy !== "all" && byStudy.has(exportStudy) ? exportStudy : null;
    const filtered = filterExportRows(allRows, exportScope, studyFilter);
    if (filtered.length === 0) {
      setExportNotice(t("researcher.export.empty"));
      return;
    }
    const studySlug = studyFilter
      ? studyNameOf(fromHex(studyFilter))
      : byStudy.size === 1
        ? studyNameOf(fromHex([...byStudy.keys()][0] ?? ""))
        : undefined;
    const artifact = buildResearcherExport(filtered, exportFormat, {
      network: settings.networkId,
      contract: settings.contractAddress,
      scope: exportScope,
      ...(studySlug ? { studySlug } : {}),
    });
    downloadText(artifact.content, artifact.fileName, artifact.mimeType);
    setExportNotice(
      t("researcher.export.done", { count: artifact.rowCount, file: artifact.fileName }),
    );
  };

  const chosen = rows.find((row) => row.r.requestSecret === selected) ?? null;

  /** A request as a row: its answer as a ring, the participant, when it was made. */
  const requestRow = ({ r, status, participant }: (typeof rows)[number]) => (
    <ItemRow
      key={r.requestSecret}
      testId="answer-row"
      state={RING[status]}
      title={t(`researcher.status.${status}`)}
      stateText={t(`researcher.status.${status}`)}
      selected={selected === r.requestSecret}
      onSelect={() => setSelected(selected === r.requestSecret ? null : r.requestSecret)}
      chips={
        <>
          {participant ? (
            <Chip mono title={participant}>{`${participant.slice(0, 10)}…`}</Chip>
          ) : null}
          <Chip icon="clock" mono>
            {timeOf(r.at)}
          </Chip>
        </>
      }
      end={
        status === "unopened" ? (
          <button
            type="button"
            className="link-button"
            disabled={action.busy || !approved || needsWallet}
            onClick={() => void open(r)}
          >
            {t("researcher.openAgain")}
          </button>
        ) : status === "yes" || status === "no" ? (
          <Chip kind="ledger">{t("ui.onLedger")}</Chip>
        ) : (
          <Chip kind="box">{t("researcher.status.opened")}</Chip>
        )
      }
    />
  );

  const answersList = (list: typeof rows) =>
    list.length === 0 ? (
      <p className="muted">{t("researcher.answers.none")}</p>
    ) : (
      <div data-testid="researcher-answers">
        {[...byStudy]
          .map(([study, all]) => [study, all.filter((row) => list.includes(row))] as const)
          .filter(([, shown]) => shown.length > 0)
          .map(([study, shown]) => {
            const tally = totals.get(study);
            return (
              <ItemSection
                key={study}
                title={studyNameOf(fromHex(study))}
                count={shown.length}
                aside={
                  tally
                    ? t("researcher.tally", {
                        yes: tally.yes,
                        no: tally.no,
                        waiting: tally.waiting,
                        people: tally.people.size,
                      })
                    : undefined
                }
              >
                {shown.map(requestRow)}
              </ItemSection>
            );
          })}
      </div>
    );

  const requestPanel = chosen ? (
    <DetailPanel
      title={studyNameOf(fromHex(chosen.r.study))}
      subtitle={t(`researcher.status.${chosen.status}`)}
      onClose={() => setSelected(null)}
      focusOnOpen
    >
      <DetailSection title={t("ui.properties")}>
        <PropertyTiles
          items={[
            {
              key: "status",
              icon: "shield-check",
              label: t("researcher.answers.answer"),
              value: t(`researcher.status.${chosen.status}`),
              strong: true,
            },
            {
              key: "made",
              icon: "clock",
              label: t("researcher.answers.made"),
              value: timeOf(chosen.r.at),
            },
            {
              key: "participant",
              icon: "hash",
              label: t("researcher.answers.participant"),
              value: chosen.participant ? (
                <span className="mono">{`${chosen.participant.slice(0, 16)}…`}</span>
              ) : (
                "—"
              ),
            },
          ]}
        />
      </DetailSection>
      {(chosen.status === "waiting" || chosen.status === "unopened") && (
        <DetailSection title={t("researcher.new.give")}>
          <QrTile value={requestCodeOf(chosen.r)} label={t("researcher.new.qrLabel")} caption="" />
        </DetailSection>
      )}
      {chosen.status === "unopened" && (
        <p className="notice" role="note">
          {t("researcher.unopened")}
        </p>
      )}
    </DetailPanel>
  ) : null;

  const actionPanel =
    view === "new" && panelOpen && (steps || latest) ? (
      <DetailPanel
        title={t("researcher.new.title")}
        {...(latest ? { subtitle: studyNameOf(fromHex(latest.study)) } : {})}
        onClose={() => setPanelOpen(false)}
      >
        {latest && (
          <DetailSection title={t("researcher.new.give")}>
            <QrTile
              value={requestCodeOf(latest)}
              label={t("researcher.new.qrLabel")}
              caption=""
              testId="request-qr"
              textTestId="request-code"
            />
          </DetailSection>
        )}
        {steps && (
          <DetailSection title={t("ui.timeline")}>
            <Timeline steps={steps} label={t("steps.label")} announce={false} />
          </DetailSection>
        )}
        <ActionStatus {...action} network={settings.networkId} />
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
      </DetailPanel>
    ) : null;

  const filePanel =
    view === "files" && panelOpen && paySteps ? (
      <DetailPanel title={t("researcher.file.title")} onClose={() => setPanelOpen(false)}>
        <DetailSection title={t("ui.timeline")}>
          <Timeline steps={paySteps} label={t("researcher.file.title")} announce={false} />
        </DetailSection>
        {stage && (
          <p className="status" role="status">
            {t(`stage.${stage}`)}
          </p>
        )}
        {failure && (
          <p className="status status--error" role="alert">
            {failureText(failure, settings.networkId)}
          </p>
        )}
        {paid && (
          <p className="status" role="status" data-testid="file-paid">
            {t("researcher.file.paid")} <code className="break">{paid.txId}</code>
          </p>
        )}
      </DetailPanel>
    ) : null;

  const sidebar = (
    <Sidebar
      party="researcher"
      counts={{ answers: answered, waiting: waiting.length, activity: history.length }}
      studies={studies.map(([id]) => ({
        id: toHex(id),
        name: studyNameOf(id),
        count: mine.filter((r) => r.study === toHex(id)).length,
      }))}
    />
  );

  const standing =
    secret === null ? (
      <section className="section" aria-labelledby="identity-heading">
        <h2 id="identity-heading" className="heading">
          {t("researcher.setup.title")}
        </h2>
        <p className="hint">{t("researcher.setup.hint")}</p>
        <button
          type="button"
          className="bracketed"
          onClick={() => void setSecret(crypto.getRandomValues(new Uint8Array(32)))}
        >
          {t("researcher.setup.create")}
        </button>
      </section>
    ) : (
      <FieldRows
        label={t("wallet.title")}
        rows={[
          {
            label: t("wallet.title"),
            value: connection
              ? shortAddress(connection.addresses.unshielded)
              : t("researcher.wallet.notConnected"),
            mono: Boolean(connection),
            action: connection ? (
              <ReconnectWalletButton networkId={settings.networkId} className="link-button" />
            ) : undefined,
          },
          {
            label: t("researcher.status"),
            value:
              ledger === null ? (
                "…"
              ) : approved ? (
                <span data-testid="researcher-approved">
                  <StatusPill kind="success">{t("researcher.pill.approved")}</StatusPill>
                </span>
              ) : (
                <span data-testid="researcher-not-approved">
                  <StatusPill kind="neutral">{t("researcher.pill.notApproved")}</StatusPill>
                </span>
              ),
          },
          { label: t("researcher.studies"), value: String(studies.length) },
        ]}
      />
    );

  let body: ReactNode;
  if (!connection && !hrdfPayerAvailable) {
    body = (
      <div className="single-section">
        <WalletPanel networkId={settings.networkId} />
        <p className="notice">{t("researcher.needWallet")}</p>
      </div>
    );
  } else if (view === "new") {
    body = (
      <>
        {secret === null ? <div className="single-section">{standing}</div> : standing}
        {researcherId && !approved && (
          <div className="single-section">
            <section className="section" aria-labelledby="researcher-id-heading">
              <h2 id="researcher-id-heading" className="heading">
                {t("admin.researcher.id")}
              </h2>
              <QrTile
                value={toHex(researcherId)}
                label={t("researcher.qrLabel")}
                caption={t("researcher.giveId")}
                textTestId="researcher-id"
              />
              <button type="button" className="bracketed" onClick={refresh}>
                {t("researcher.checkAgain")}
              </button>
            </section>
          </div>
        )}
        {approved && (
          <ViewLayout centered panel={actionPanel}>
            <section className="section compose" aria-labelledby="new-request-heading">
              <h2 id="new-request-heading" className="heading">
                {t("researcher.new.title")}
              </h2>
              <p className="hint">{t("researcher.new.hint")}</p>
              <div className="field">
                <label htmlFor="request-study">{t("researcher.new.study")}</label>
                <select id="request-study" value={study} onChange={(e) => setStudy(e.target.value)}>
                  <option value="">—</option>
                  {studies.map(([id, s]) => (
                    <option key={toHex(id)} value={toHex(id)}>
                      {studyNameOf(id)} (
                      {t("admin.studies.rule", { threshold: String(s.glucoseThreshold) })})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="request-batch">{t("researcher.batch.count")}</label>
                <select
                  id="request-batch"
                  value={String(batchCount)}
                  onChange={(e) => setBatchCount(Number(e.target.value))}
                >
                  {[1, 5, 10, 20].map((n) => (
                    <option key={n} value={String(n)}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
              <Segmented
                name="researcher-prover"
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
              {researcherPayers.length > 1 && (
                <Segmented
                  name="researcher-payer"
                  label={t("payer.legend")}
                  value={payer}
                  onChange={setPayer}
                  options={researcherPayers.map((p) => ({
                    value: p,
                    label: t(`payer.${p}`),
                    hint: t(p === "hrdf" ? "researcher.payer.hrdf.hint" : "payer.own.hint"),
                  }))}
                />
              )}
              {needsWallet && <WalletPanel networkId={settings.networkId} />}
              {batchProgress && (
                <p className="status" role="status">
                  {t("researcher.batch.progress", {
                    current: batchProgress.current,
                    total: batchProgress.total,
                  })}
                </p>
              )}
              <PrimaryButton
                disabled={study === "" || action.busy || needsWallet}
                onPress={() => void newRequest()}
              >
                {t("researcher.new.create")}
              </PrimaryButton>
              {study !== "" && (
                <div className="pack-export-section">
                  <div className="field">
                    <label htmlFor="pack-passphrase">{t("researcher.pack.passphrase")}</label>
                    <div className="input-action-row">
                      <input
                        id="pack-passphrase"
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        value={packPassphrase}
                        onChange={(e) => {
                          setPackPassphrase(e.target.value);
                          setPackNotice(null);
                        }}
                      />
                      <button
                        type="button"
                        className="bracketed"
                        onClick={() => {
                          setPackPassphrase(generatePassphrase());
                          setPackNotice(null);
                        }}
                      >
                        {t("copy.generate")}
                      </button>
                      {packPassphrase.trim() !== "" && (
                        <CopyButton
                          text={packPassphrase.trim()}
                          label={t("researcher.pack.passphrase")}
                        />
                      )}
                    </div>
                  </div>
                  <div className="actions-row">
                    <button
                      type="button"
                      className="bracketed"
                      data-testid="export-request-pack"
                      disabled={packEncrypting}
                      onClick={() => void exportRequestPack(study)}
                    >
                      {packEncrypting ? t("copy.encrypting") : t("researcher.pack.export")}
                    </button>
                  </div>
                  <p className="hint">{t("researcher.pack.hint")}</p>
                  {packNotice && (
                    <p className="status" role="status">
                      {packNotice}
                    </p>
                  )}
                </div>
              )}
              {study === "" && (
                <>
                  <p className="hint">{t("researcher.pack.hint")}</p>
                  {packNotice && (
                    <p className="status" role="status">
                      {packNotice}
                    </p>
                  )}
                </>
              )}
            </section>
          </ViewLayout>
        )}
      </>
    );
  } else if (view === "answers" || view === "waiting") {
    body = (
      <ViewLayout panel={requestPanel}>
        <div className="view-tools">
          {view === "answers" && rows.length > 0 && (
            <fieldset
              className="export-bar"
              aria-label={t("researcher.export.label")}
              data-testid="export-bar"
            >
              {byStudy.size > 1 && (
                <select
                  aria-label={t("researcher.export.study")}
                  value={byStudy.has(exportStudy) ? exportStudy : "all"}
                  onChange={(e) => setExportStudy(e.target.value)}
                  data-testid="export-study"
                >
                  <option value="all">{t("researcher.export.study.all")}</option>
                  {[...byStudy.keys()].map((s) => (
                    <option key={s} value={s}>
                      {studyNameOf(fromHex(s))}
                    </option>
                  ))}
                </select>
              )}
              <select
                aria-label={t("researcher.export.scope")}
                value={exportScope}
                onChange={(e) => setExportScope(e.target.value as ExportScope)}
                data-testid="export-scope"
              >
                <option value="all">{t("researcher.export.scope.all")}</option>
                <option value="answered">{t("researcher.export.scope.answered")}</option>
              </select>
              <select
                aria-label={t("researcher.export.format")}
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
                data-testid="export-format"
              >
                {EXPORT_FORMATS.map((fmt) => (
                  <option key={fmt} value={fmt}>
                    {t(`researcher.export.format.${fmt}`)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="bracketed"
                onClick={exportAnswers}
                data-testid="export-answers"
              >
                <Icon name="download" /> {t("researcher.export.button")}
              </button>
            </fieldset>
          )}
          <button type="button" className="link-button view-tools__end" onClick={refresh}>
            {t("researcher.answers.refresh")}
          </button>
          {view === "waiting" &&
            [...byStudy]
              .filter(([, all]) => all.some((row) => row.status === "waiting"))
              .map(([s]) => (
                <button
                  key={s}
                  type="button"
                  className="bracketed"
                  data-testid={`export-pack-${s.slice(0, 8)}`}
                  disabled={packEncrypting}
                  onClick={() => void exportRequestPack(s)}
                >
                  {t("researcher.pack.export")} ({studyNameOf(fromHex(s))})
                </button>
              ))}
        </div>
        {view === "answers" && exportNotice && (
          <p className="status" role="status" data-testid="export-notice">
            {exportNotice}
          </p>
        )}
        {view === "answers" && totals.size > 0 && (
          <ul className="totals" data-testid="researcher-totals">
            {[...totals].map(([s, tally]) => (
              <li key={s}>
                {t("researcher.totals", {
                  study: studyNameOf(fromHex(s)),
                  yes: tally.yes,
                  no: tally.no,
                  waiting: tally.waiting,
                  people: tally.people.size,
                })}
              </li>
            ))}
          </ul>
        )}
        {rows.some((row) => row.status === "unopened") && (
          <p className="notice" role="note">
            {t("researcher.unopened")}
          </p>
        )}
        {answersList(view === "answers" ? rows : waiting)}
      </ViewLayout>
    );
  } else if (view === "files") {
    body = (
      <ViewLayout centered panel={filePanel}>
        <section className="section compose" aria-labelledby="pay-heading">
          <h2 id="pay-heading" className="heading">
            {t("researcher.file.title")}
          </h2>
          {researcherPayers.length > 1 && (
            <Segmented
              name="researcher-file-payer"
              label={t("payer.legend")}
              value={payer}
              onChange={setPayer}
              options={researcherPayers.map((p) => ({
                value: p,
                label: t(`payer.${p}`),
                hint: t(p === "hrdf" ? "researcher.payer.hrdf.hint" : "payer.own.hint"),
              }))}
            />
          )}
          {needsWallet && <WalletPanel networkId={settings.networkId} />}
          <DropZone
            label={t("researcher.file.open")}
            hint={t("researcher.file.drop")}
            accept="application/json,.json"
            disabled={stage !== null || needsWallet}
            onFile={(f) => {
              setPanelOpen(true);
              void payFile(f);
            }}
          />
          {fileProblem && (
            <p className="status status--error" role="alert">
              {fileProblem}
            </p>
          )}
          {fileCheck && <ValidationFooter ok={fileCheck.ok} text={fileCheck.text} />}
        </section>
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
              const c = ctx(entry.payer ?? "own");
              if (c) void action.retry(entry, c).then(refresh);
            },
            lang,
          ),
        )}
      />
    );
  }

  const LEDES: Record<typeof view, ProdKey> = {
    new: "researcher.lede",
    answers: "researcher.answers.hint",
    waiting: "researcher.waiting.lede",
    files: "researcher.file.hint",
    activity: "activity.lede",
  };

  return (
    <RoleLayout sidebar={sidebar}>
      <ViewHead
        icon={
          view === "activity" ? <Icon name="activity" /> : <IsoIcon name={ICONS.researcher[view]} />
        }
        title={t(viewKey("researcher", view))}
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
