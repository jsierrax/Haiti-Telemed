import { pureCircuits } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { sanitizeNumericInput } from "../../lib/visitForm";
import { useAction } from "../action";
import { stepsOf } from "../actionSteps";
import { activityOf, dayOf } from "../activity";
import { readUrlOf } from "../chain/read";
import ActionStatus from "../components/ActionStatus";
import LedgerPanel from "../components/LedgerPanel";
import { useHistory } from "../history";
import { type ProdKey, useProdT } from "../i18n";
import { inspectorItems } from "../inspectorItems";
import { useSavedProver } from "../ProverChoice";
import type { Settings } from "../settings";
import RoleLayout from "../shell/RoleLayout";
import Sidebar from "../shell/Sidebar";
import { shortAddress } from "../shell/WalletChip";
import { useLedger, useVaultEntry } from "../store";
import { studyIdOf, studyNameOf } from "../studies";
import ActivityList from "../ui/ActivityList";
import Chip from "../ui/Chip";
import { DetailPanel, DetailSection, PropertyTiles } from "../ui/DetailPanel";
import Disclosure from "../ui/Disclosure";
import FieldRows from "../ui/FieldRows";
import { Icon, IsoIcon } from "../ui/Icon";
import { ItemRow, ItemSection, ViewHead } from "../ui/ItemList";
import PrimaryButton from "../ui/PrimaryButton";
import SecretField from "../ui/SecretField";
import Segmented from "../ui/Segmented";
import Timeline from "../ui/Timeline";
import ValidationFooter from "../ui/ValidationFooter";
import { fromHex, toHex } from "../vault";
import { ICONS, useView, viewKey } from "../views";
import WalletPanel, { ReconnectWalletButton } from "../WalletPanel";
import { currentConnection, subscribeConnection } from "../wallet";

/**
 * A clinic this administrator registered, or a researcher it approved, as kept in its vault: the
 * name is never on-chain.
 */
type RegisteredClinic = { readonly id: string; readonly name: string; readonly at: string };
type ApprovedResearcher = RegisteredClinic;

type Task = "clinic" | "researcher" | "study";

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * HRDF: registers clinics and approves researchers by their ID, and opens studies, paid by its own wallet. On the left, what
 * the administrator does; on the right, what happened (doc/PREPROD_WEB_APP_DESIGN.md).
 */
export default function AdminPage({ settings }: { settings: Settings }) {
  const { t, lang } = useProdT();
  const connection = useSyncExternalStore(subscribeConnection, currentConnection);
  const readUrl = readUrlOf(settings, connection);
  const {
    ledger,
    error: readError,
    refresh,
  } = useLedger(connection ? readUrl : null, settings.contractAddress);
  const [secret, setSecret] = useVaultEntry<Uint8Array>("admin/secret");
  const [clinics, setClinics] = useVaultEntry<RegisteredClinic[]>("admin/clinics");
  const [researchers, setResearchers] = useVaultEntry<ApprovedResearcher[]>("admin/researchers");
  const [prover, setProver] = useSavedProver(settings.provers, "admin");
  const action = useAction("admin");
  const history = useHistory("admin");

  const [secretText, setSecretText] = useState("");
  const [secretProblem, setSecretProblem] = useState<string | null>(null);
  const [clinicName, setClinicName] = useState("");
  const [clinicId, setClinicId] = useState("");
  const [researcherName, setResearcherName] = useState("");
  const [researcherId, setResearcherId] = useState("");
  const [studyName, setStudyName] = useState("");
  const [threshold, setThreshold] = useState("");
  const [formProblem, setFormProblem] = useState<string | null>(null);
  const view = useView("admin");
  const [selected, setSelected] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  // The view an action was started from: its panel shows there only.
  const [actionView, setActionView] = useState<string>("clinics");

  const importSecret = async () => {
    const text = secretText.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(text)) return setSecretProblem(t("admin.secret.invalid"));
    if (!ledger) return setSecretProblem(t("admin.secret.noLedger"));
    const sk = fromHex(text);
    if (!sameBytes(pureCircuits.adminId(sk), ledger.admin)) {
      return setSecretProblem(t("admin.secret.wrong"));
    }
    setSecretProblem(null);
    setSecretText("");
    await setSecret(sk);
  };

  const ctx = () => (connection && readUrl ? { settings, connection, prover, readUrl } : null);

  // What the form says as it is typed (the reference's "✓ Valid JSON").
  const id = clinicId.trim().toLowerCase();
  const name = clinicName.trim();
  const clinicCheck: { ok: boolean | null; text: string } =
    name === "" && id === ""
      ? { ok: null, text: t("admin.check.clinicEmpty") }
      : name === "" || name.length > 60
        ? { ok: false, text: t("admin.clinic.nameInvalid") }
        : !/^[0-9a-f]{64}$/.test(id)
          ? { ok: false, text: t("admin.clinic.idInvalid") }
          : ledger?.registered.member(pureCircuits.registeredTag(fromHex(id)))
            ? { ok: false, text: t("admin.clinic.already") }
            : { ok: true, text: t("admin.check.clinicReady", { name }) };
  const rid = researcherId.trim().toLowerCase();
  const rname = researcherName.trim();
  const researcherCheck: { ok: boolean | null; text: string } =
    rname === "" && rid === ""
      ? { ok: null, text: t("admin.check.researcherEmpty") }
      : rname === "" || rname.length > 60
        ? { ok: false, text: t("admin.researcher.nameInvalid") }
        : !/^[0-9a-f]{64}$/.test(rid)
          ? { ok: false, text: t("admin.researcher.idInvalid") }
          : ledger?.approved.member(pureCircuits.approvedTag(fromHex(rid)))
            ? { ok: false, text: t("admin.researcher.already") }
            : { ok: true, text: t("admin.check.researcherReady", { name: rname }) };
  const studyId = studyIdOf(studyName);
  const value = Number(threshold.trim());
  const studyCheck: { ok: boolean | null; text: string } =
    studyName.trim() === "" && threshold.trim() === ""
      ? { ok: null, text: t("admin.check.studyEmpty") }
      : !studyId
        ? { ok: false, text: t("admin.study.nameInvalid") }
        : !/^\d+$/.test(threshold.trim()) || value < 1 || value > 65535
          ? { ok: false, text: t("admin.study.thresholdInvalid") }
          : ledger?.studies.member(studyId)
            ? { ok: false, text: t("admin.study.already") }
            : {
                ok: true,
                text: t("admin.check.studyReady", { name: studyName.trim(), threshold: value }),
              };

  const registerClinic = async () => {
    setFormProblem(null);
    setActionView(view);
    setSelected(null);
    if (!clinicCheck.ok) return setFormProblem(clinicCheck.text);
    const c = ctx();
    if (!c || !secret) return;
    const done = await action.run(
      {
        circuit: "registerClinic",
        args: [fromHex(id)],
        privateState: { secretKey: secret, visit: null },
        landing: { kind: "clinic", id },
        subject: name,
      },
      c,
    );
    if (done) {
      await setClinics([...(clinics ?? []), { id, name, at: new Date().toISOString() }]);
      setClinicId("");
      setClinicName("");
      refresh();
    }
  };

  const approveResearcher = async () => {
    setFormProblem(null);
    setActionView(view);
    setSelected(null);
    if (!researcherCheck.ok) return setFormProblem(researcherCheck.text);
    const c = ctx();
    if (!c || !secret) return;
    const done = await action.run(
      {
        circuit: "approveResearcher",
        args: [fromHex(rid)],
        privateState: { secretKey: secret, visit: null },
        landing: { kind: "researcher", id: rid },
        subject: rname,
      },
      c,
    );
    if (done) {
      await setResearchers([
        ...(researchers ?? []),
        { id: rid, name: rname, at: new Date().toISOString() },
      ]);
      setResearcherId("");
      setResearcherName("");
      refresh();
    }
  };

  const openStudy = async () => {
    setFormProblem(null);
    setActionView(view);
    setSelected(null);
    if (!studyCheck.ok || !studyId) return setFormProblem(studyCheck.text);
    const c = ctx();
    if (!c || !secret) return;
    const done = await action.run(
      {
        circuit: "createStudy",
        args: [studyId, BigInt(value)],
        privateState: { secretKey: secret, visit: null },
        landing: { kind: "study", id: toHex(studyId) },
        subject: studyName.trim(),
      },
      c,
    );
    if (done) {
      setStudyName("");
      setThreshold("");
      refresh();
    }
  };

  const studies = ledger ? [...ledger.studies] : [];
  const steps = stepsOf(action, { prover, payer: "own" }, t);
  const ready = connection && secret;
  const task: Task =
    view === "researchers" ? "researcher" : view === "studies" ? "study" : "clinic";
  const allClinics = clinics ?? [];
  const allResearchers = researchers ?? [];

  const proverChoice = (
    <Segmented
      name="admin-prover"
      label={t("prover.legend")}
      value={prover}
      onChange={setProver}
      options={settings.provers.map((p) => ({
        value: p,
        label: t(`prover.${p}`),
        hint: t(`prover.${p}.hint`),
      }))}
    />
  );

  const submit = () => {
    setPanelOpen(true);
    void (task === "clinic"
      ? registerClinic()
      : task === "researcher"
        ? approveResearcher()
        : openStudy());
  };

  const form = (
    <section className="section compose" aria-labelledby="task-heading">
      <h2 id="task-heading" className="heading">
        {t(`admin.${task}.title`)}
      </h2>
      {task === "clinic" ? (
        <>
          <p className="hint">{t("admin.clinic.hint")}</p>
          <div className="field">
            <label htmlFor="clinic-name">{t("admin.clinic.name")}</label>
            <input
              id="clinic-name"
              autoComplete="off"
              value={clinicName}
              onChange={(e) => setClinicName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="clinic-id">{t("admin.clinic.id")}</label>
            <input
              id="clinic-id"
              className="input--wide"
              autoComplete="off"
              spellCheck={false}
              value={clinicId}
              onChange={(e) => setClinicId(e.target.value)}
            />
          </div>
          <ValidationFooter ok={clinicCheck.ok} text={clinicCheck.text} />
        </>
      ) : task === "researcher" ? (
        <>
          <p className="hint">{t("admin.researcher.hint")}</p>
          <div className="field">
            <label htmlFor="researcher-name">{t("admin.researcher.name")}</label>
            <input
              id="researcher-name"
              autoComplete="off"
              value={researcherName}
              onChange={(e) => setResearcherName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="researcher-id">{t("admin.researcher.id")}</label>
            <input
              id="researcher-id"
              className="input--wide"
              autoComplete="off"
              spellCheck={false}
              value={researcherId}
              onChange={(e) => setResearcherId(e.target.value)}
            />
          </div>
          <ValidationFooter ok={researcherCheck.ok} text={researcherCheck.text} />
        </>
      ) : (
        <>
          <p className="hint">{t("admin.study.hint")}</p>
          <div className="field">
            <label htmlFor="study-name">{t("admin.study.name")}</label>
            <input
              id="study-name"
              autoComplete="off"
              value={studyName}
              onChange={(e) => setStudyName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="study-threshold">
              {t("admin.study.threshold")} <span className="muted">(mg/dL)</span>
            </label>
            <input
              id="study-threshold"
              inputMode="numeric"
              autoComplete="off"
              value={threshold}
              onChange={(e) => setThreshold(sanitizeNumericInput(e.target.value, 0))}
            />
          </div>
          <ValidationFooter ok={studyCheck.ok} text={studyCheck.text} />
        </>
      )}
      {proverChoice}
      {formProblem && (
        <p className="status status--error" role="alert">
          {formProblem}
        </p>
      )}
      <PrimaryButton disabled={action.busy} onPress={submit}>
        {task === "clinic"
          ? t("admin.clinic.register")
          : task === "researcher"
            ? t("admin.researcher.approve")
            : t("admin.study.open")}
      </PrimaryButton>
    </section>
  );

  // The action's panel stays with the view it was started from.
  const actionPanel =
    panelOpen && steps && actionView === view ? (
      <DetailPanel title={t(`admin.${task}.title`)} onClose={() => setPanelOpen(false)}>
        <DetailSection title={t("ui.timeline")}>
          <Timeline steps={steps} label={t("steps.label")} announce={false} />
        </DetailSection>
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

  /** A clinic or a researcher as a row: on the ledger once its ID is in the tree. */
  const memberRow = (m: RegisteredClinic, onLedger: boolean) => (
    <ItemRow
      key={m.id}
      state={onLedger ? "done" : "todo"}
      title={m.name}
      stateText={onLedger ? t("ui.onLedger") : t("admin.notOnLedgerYet")}
      selected={selected === m.id}
      onSelect={() => {
        setSelected(selected === m.id ? null : m.id);
        setPanelOpen(false);
      }}
      chips={
        <>
          <Chip mono title={m.id}>{`${m.id.slice(0, 8)}…`}</Chip>
          <Chip icon="calendar">{dayOf(m.at, lang)}</Chip>
        </>
      }
      end={onLedger ? <Chip kind="ledger">{t("ui.onLedger")}</Chip> : undefined}
    />
  );
  const chosenMember =
    view === "clinics"
      ? allClinics.find((c) => c.id === selected)
      : view === "researchers"
        ? allResearchers.find((r) => r.id === selected)
        : undefined;
  const memberOnLedger = (id: string) =>
    view === "clinics"
      ? !!ledger?.clinics.findPathForLeaf(fromHex(id))
      : !!ledger?.researchers.findPathForLeaf(fromHex(id));
  const memberPanel = chosenMember ? (
    <DetailPanel title={chosenMember.name} onClose={() => setSelected(null)} focusOnOpen>
      <DetailSection title={t("ui.properties")}>
        <PropertyTiles
          items={[
            {
              key: "status",
              icon: "shield-check",
              label: t("admin.onLedger"),
              value: memberOnLedger(chosenMember.id) ? t("common.yes") : t("common.no"),
              strong: true,
            },
            {
              key: "at",
              icon: "clock",
              label: t("admin.at"),
              value: dayOf(chosenMember.at, lang),
            },
          ]}
        />
      </DetailSection>
      <Disclosure
        publicItems={[
          {
            label: view === "clinics" ? t("admin.clinic.id") : t("admin.researcher.id"),
            value: chosenMember.id,
          },
        ]}
        privateItems={[
          {
            label: view === "clinics" ? t("admin.clinic.name") : t("admin.researcher.name"),
            value: chosenMember.name,
          },
        ]}
      />
    </DetailPanel>
  ) : null;

  const LEDES: Record<typeof view, ProdKey> = {
    clinics: "admin.clinics.private",
    researchers: "admin.researchers.private",
    studies: "admin.studies.lede",
    ledger: "admin.ledger.lede",
    activity: "activity.lede",
  };

  let body: ReactNode;
  if (!connection) {
    body = (
      <div className="single-section">
        <WalletPanel networkId={settings.networkId} />
        <p className="notice">{t("admin.needWallet")}</p>
      </div>
    );
  } else if (secret === null) {
    body = (
      <div className="single-section">
        <section className="section" aria-labelledby="secret-heading">
          <h2 id="secret-heading" className="heading">
            {t("admin.secret.title")}
          </h2>
          <p className="hint">{t("admin.secret.hint")}</p>
          <div className="field">
            <label htmlFor="admin-secret">{t("admin.secret.label")}</label>
            <input
              id="admin-secret"
              className="input--wide"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={secretText}
              onChange={(e) => setSecretText(e.target.value)}
            />
          </div>
          <button type="button" className="bracketed" onClick={() => void importSecret()}>
            {t("admin.secret.import")}
          </button>
          {secretProblem && (
            <p className="status status--error" role="alert">
              {secretProblem}
            </p>
          )}
        </section>
      </div>
    );
  } else if (view === "ledger") {
    body = (
      <>
        {secret && (
          <FieldRows
            label={t("admin.standing")}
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
                label: t("admin.secret.short"),
                value: <SecretField value={toHex(secret)} label={t("admin.secret.short")} />,
                action: (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => void setSecret(null)}
                  >
                    {t("admin.secret.forget")}
                  </button>
                ),
              },
            ]}
          />
        )}
        <LedgerPanel settings={settings} />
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
              const c = ctx();
              if (c) void action.retry(entry, c).then(refresh);
            },
            lang,
          ),
        )}
      />
    );
  } else {
    const rightPanel = actionPanel ?? memberPanel;
    body = (
      <>
        {view === "clinics" && ready && (
          <FieldRows
            label={t("admin.standing")}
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
                label: t("admin.secret.short"),
                value: <SecretField value={toHex(secret)} label={t("admin.secret.short")} />,
                testId: "admin-ready",
                action: (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => void setSecret(null)}
                  >
                    {t("admin.secret.forget")}
                  </button>
                ),
              },
            ]}
          />
        )}
        <div className="split-grid">
          <div className="split-col">{form}</div>
          <div className="split-col">
            {rightPanel}
            {view === "clinics" && (
              <section className="section" aria-label={t("admin.clinics.title")}>
                {allClinics.length === 0 ? (
                  <>
                    <h2 className="heading">{t("admin.clinics.title")}</h2>
                    <p className="muted">{t("admin.clinics.none")}</p>
                  </>
                ) : (
                  <div data-testid="admin-clinics">
                    <ItemSection title={t("admin.clinics.title")} count={allClinics.length}>
                      {[...allClinics]
                        .reverse()
                        .map((c) => memberRow(c, !!ledger?.clinics.findPathForLeaf(fromHex(c.id))))}
                    </ItemSection>
                  </div>
                )}
              </section>
            )}
            {view === "researchers" && (
              <section className="section" aria-label={t("admin.researchers.title")}>
                {allResearchers.length === 0 ? (
                  <>
                    <h2 className="heading">{t("admin.researchers.title")}</h2>
                    <p className="muted">{t("admin.researchers.none")}</p>
                  </>
                ) : (
                  <div data-testid="admin-researchers">
                    <ItemSection title={t("admin.researchers.title")} count={allResearchers.length}>
                      {[...allResearchers]
                        .reverse()
                        .map((r) =>
                          memberRow(r, !!ledger?.researchers.findPathForLeaf(fromHex(r.id))),
                        )}
                    </ItemSection>
                  </div>
                )}
              </section>
            )}
            {view === "studies" && (
              <section className="section" aria-label={t("admin.studies.title")}>
                {studies.length === 0 ? (
                  <>
                    <h2 className="heading">{t("admin.studies.title")}</h2>
                    <p className="muted">{t("admin.studies.none")}</p>
                  </>
                ) : (
                  <ItemSection title={t("admin.studies.title")} count={studies.length}>
                    {studies.map(([sid, study]) => (
                      <ItemRow
                        key={toHex(sid)}
                        testId="study-row"
                        state="done"
                        title={studyNameOf(sid)}
                        stateText={t("ui.onLedger")}
                        chips={
                          <Chip kind="box">
                            {t("admin.studies.rule", { threshold: String(study.glucoseThreshold) })}
                          </Chip>
                        }
                        end={<Chip kind="ledger">{t("ui.onLedger")}</Chip>}
                      />
                    ))}
                  </ItemSection>
                )}
              </section>
            )}
          </div>
        </div>
        {view === "studies" && studies.length > 0 && (
          <ul className="visually-hidden" data-testid="admin-studies">
            {studies.map(([sid, study]) => (
              <li key={toHex(sid)}>
                {studyNameOf(sid)}:{" "}
                {t("admin.studies.rule", { threshold: String(study.glucoseThreshold) })}
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  const sidebar = (
    <Sidebar
      party="admin"
      counts={{
        clinics: allClinics.length,
        researchers: allResearchers.length,
        studies: studies.length,
        activity: history.length,
      }}
      studies={studies.map(([sid]) => ({ id: toHex(sid), name: studyNameOf(sid) }))}
    />
  );

  return (
    <RoleLayout sidebar={sidebar}>
      <ViewHead
        icon={view === "activity" ? <Icon name="activity" /> : <IsoIcon name={ICONS.admin[view]} />}
        title={t(viewKey("admin", view))}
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
