import { pureCircuits } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useGoogleDrive } from "../backup/config";
import {
  GoogleDriveError,
  GoogleDriveStore,
  type GoogleToken,
  googleSignIn,
  revokeGoogleToken,
} from "../backup/googleDrive";
import { type BackupEntry, backupName, backupPrefix } from "../backup/store";
import { readLedger } from "../chain/indexer";
import { readUrlOf } from "../chain/read";
import { useProdT } from "../i18n";
import { downloadText } from "../proofFile";
import type { Settings } from "../settings";
import {
  connectRole,
  createRole,
  destroyRole,
  lockRole,
  restoreRole,
  unlockedVault,
  unlockRole,
  useLedger,
  useRoleState,
} from "../store";
import { Icon } from "../ui/Icon";
import { exportBackup, fromHex, MIN_PASSPHRASE, type Role, readBackup, VaultError } from "../vault";
import WalletPanel from "../WalletPanel";
import { currentConnection, subscribeConnection } from "../wallet";

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/** A passphrase field: hidden as typed, never filled by the browser's password manager. */
function Passphrase({
  id,
  label,
  value,
  onChange,
  invalid,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="password"
        autoComplete="new-password"
        spellCheck={false}
        value={value}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** The text for a vault or Google Drive error, or the error's message. */
function useProblemText() {
  const { t } = useProdT();
  return (err: unknown) =>
    err instanceof VaultError
      ? t(`vault.problem.${err.problem}`, { detail: err.detail })
      : err instanceof GoogleDriveError
        ? t(`drive.problem.${err.problem}`, { detail: err.detail })
        : String(err instanceof Error ? err.message : err);
}

/** "2026-11-27 16:40 UTC": when a backup in Drive was made. */
const whenOf = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

/**
 * Restores the patient's vault from a backup in their Google Drive: sign in, pick one of the
 * backups the app keeps there, give its passphrase. The access Google gave ends afterwards.
 */
function RestoreFromDrive({ role, clientId }: { role: Role; clientId: string }) {
  const { t } = useProdT();
  const problemText = useProblemText();
  const [token, setToken] = useState<GoogleToken | null>(null);
  const [entries, setEntries] = useState<BackupEntry[] | null>(null);
  const [chosen, setChosen] = useState("");
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The access Google gave, until it is revoked: once, after the restore or on leaving the screen.
  const live = useRef<string | null>(null);
  const endAccess = () => {
    if (live.current) void revokeGoogleToken(live.current);
    live.current = null;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on leaving the screen.
  useEffect(() => endAccess, []);

  const find = () => {
    setProblem(null);
    let signIn: Promise<GoogleToken>;
    try {
      signIn = googleSignIn(clientId);
    } catch (err) {
      return setProblem(problemText(err));
    }
    setBusy(true);
    void (async () => {
      try {
        const got = await signIn;
        live.current = got.accessToken;
        setToken(got);
        const found = await new GoogleDriveStore(got.accessToken).list(backupPrefix(role));
        setEntries(found);
        setChosen(found[0]?.id ?? "");
      } catch (err) {
        setProblem(problemText(err));
      } finally {
        setBusy(false);
      }
    })();
  };

  const restore = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !chosen) return;
    setBusy(true);
    setProblem(null);
    try {
      const text = await new GoogleDriveStore(token.accessToken).load(chosen);
      const backup = readBackup(text, role);
      if (!backup) throw new VaultError("backup", "");
      await connectRole(role, () => restoreRole(backup, pass));
      endAccess();
    } catch (err) {
      setProblem(problemText(err));
      setBusy(false);
    }
  };

  return (
    <section className="section" aria-labelledby="gate-drive-heading">
      <h2 id="gate-drive-heading" className="heading-sm">
        {t("drive.restore.title")}
      </h2>
      <p className="hint">{t("drive.restore.hint")}</p>
      {entries === null ? (
        <button type="button" className="bracketed" disabled={busy} onClick={find}>
          {t("drive.restore.find")}
        </button>
      ) : entries.length === 0 ? (
        <p className="muted">{t("drive.restore.none")}</p>
      ) : (
        <form onSubmit={(e) => void restore(e)} noValidate>
          <div className="field">
            <label htmlFor="drive-backup">{t("drive.restore.which")}</label>
            <select id="drive-backup" value={chosen} onChange={(e) => setChosen(e.target.value)}>
              {entries.map((b) => (
                <option key={b.id} value={b.id}>
                  {whenOf(b.modified)}
                </option>
              ))}
            </select>
          </div>
          <Passphrase
            id="drive-backup-pass"
            label={t("gate.backupPassphrase")}
            value={pass}
            onChange={setPass}
          />
          <button type="submit" className="bracketed" disabled={busy}>
            {t("gate.restore")}
          </button>
        </form>
      )}
      {busy && (
        <p className="status" role="status">
          {t("drive.working")}
        </p>
      )}
      {problem && (
        <p className="status status--error" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

/** Creates the role's vault, or restores it from a backup. */
function CreateVault({ role, settings }: { role: Role; settings?: Settings }) {
  const { t } = useProdT();
  const problemText = useProblemText();
  const isAdmin = role === "admin";
  const connection = useSyncExternalStore(subscribeConnection, currentConnection);
  const readUrl = isAdmin && settings ? readUrlOf(settings, connection) : null;
  const { ledger } = useLedger(readUrl, settings?.contractAddress ?? "");
  const [adminSecret, setAdminSecret] = useState("");
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [backupPass, setBackupPass] = useState("");
  const name = t(`gate.role.${role}`);
  const driveClient = useGoogleDrive(role);

  const resolveAdminHash = async (): Promise<Uint8Array | null> => {
    if (ledger) return ledger.admin;
    if (!readUrl || !settings) return null;
    try {
      const fresh = await readLedger(readUrl, settings.contractAddress);
      return fresh.admin;
    } catch {
      return null;
    }
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (pass.length < MIN_PASSPHRASE) {
      return setProblem(t("vault.problem.weak", { detail: MIN_PASSPHRASE }));
    }
    if (pass !== again) return setProblem(t("gate.mismatch"));

    let verifiedAdminKey: Uint8Array | null = null;
    if (isAdmin) {
      const hex = adminSecret.trim().toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(hex)) return setProblem(t("admin.secret.invalid"));
      setBusy(true);
      setProblem(null);
      const expected = await resolveAdminHash();
      if (!expected) {
        setBusy(false);
        return setProblem(t("admin.secret.noLedger"));
      }
      const sk = fromHex(hex);
      if (!sameBytes(pureCircuits.adminId(sk), expected)) {
        setBusy(false);
        return setProblem(t("admin.secret.wrong"));
      }
      verifiedAdminKey = sk;
    } else {
      setBusy(true);
      setProblem(null);
    }

    try {
      await connectRole(role, async () => {
        await createRole(role, pass);
        if (verifiedAdminKey) {
          const open = unlockedVault("admin");
          if (open) await open.put("admin/secret", verifiedAdminKey);
        }
      });
    } catch (err) {
      setProblem(problemText(err));
      setBusy(false);
    }
  };

  const restore = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    const backup = readBackup(await file.text(), role);
    if (!backup) return setProblem(t("vault.problem.backup"));
    setBusy(true);
    setProblem(null);
    let expectedAdmin: Uint8Array | null = null;
    if (isAdmin) {
      expectedAdmin = await resolveAdminHash();
      if (!expectedAdmin) {
        setBusy(false);
        return setProblem(t("admin.secret.noLedger"));
      }
    }
    try {
      const verifyAdmin = expectedAdmin
        ? (entries: Record<string, unknown>) => {
            const sk = entries["admin/secret"];
            return (
              sk instanceof Uint8Array &&
              sk.length === 32 &&
              sameBytes(pureCircuits.adminId(sk), expectedAdmin)
            );
          }
        : undefined;
      await connectRole(role, () => restoreRole(backup, backupPass, verifyAdmin));
    } catch (err) {
      if (isAdmin && err instanceof VaultError && err.problem === "backup") {
        setProblem(t("admin.secret.wrong"));
      } else {
        setProblem(problemText(err));
      }
      setBusy(false);
    }
  };

  return (
    <>
      {isAdmin && settings && !readUrl && (
        <section className="section">
          <WalletPanel networkId={settings.networkId} />
          <p className="hint">{t("gate.admin.needReader")}</p>
        </section>
      )}
      <section className="section" aria-labelledby="gate-create-heading">
        <h2 id="gate-create-heading" className="heading">
          {t("gate.create.title")}
        </h2>
        <p className="hint">{t("gate.create.hint", { role: name })}</p>
        {isAdmin && (
          <p className="notice" role="note" data-testid="gate-admin-notice">
            {t("gate.admin.hint")}
          </p>
        )}
        <form onSubmit={(e) => void create(e)} noValidate>
          {isAdmin && (
            <Passphrase
              id="gate-admin-secret"
              label={t("admin.secret.label")}
              value={adminSecret}
              onChange={setAdminSecret}
            />
          )}
          <Passphrase id="gate-pass" label={t("gate.passphrase")} value={pass} onChange={setPass} />
          <Passphrase
            id="gate-again"
            label={t("gate.again")}
            value={again}
            onChange={setAgain}
            invalid={again !== "" && again !== pass}
          />
          <button type="submit" className="bracketed" disabled={busy}>
            {t("gate.create")}
          </button>
        </form>
      </section>
      <section className="section" aria-labelledby="gate-restore-heading">
        <h2 id="gate-restore-heading" className="heading-sm">
          {t("gate.restore.title")}
        </h2>
        <p className="hint">{t("gate.restore.hint", { role: name })}</p>
        <form onSubmit={(e) => void restore(e)} noValidate>
          <div className="field">
            <label htmlFor="gate-file">{t("gate.restore.file")}</label>
            <input
              id="gate-file"
              type="file"
              accept="application/json,.json"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <Passphrase
            id="gate-backup-pass"
            label={t("gate.backupPassphrase")}
            value={backupPass}
            onChange={setBackupPass}
          />
          <button type="submit" className="bracketed" disabled={busy || !file}>
            {t("gate.restore")}
          </button>
        </form>
      </section>
      {driveClient && <RestoreFromDrive role={role} clientId={driveClient} />}
      {busy && (
        <p className="status" role="status">
          {t("gate.working")}
        </p>
      )}
      {problem && (
        <p className="status status--error" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

/** Unlocks the role's vault, or deletes it when its passphrase is forgotten. */
function UnlockVault({ role }: { role: Role }) {
  const { t } = useProdT();
  const problemText = useProblemText();
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const name = t(`gate.role.${role}`);

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      await connectRole(role, () => unlockRole(role, pass));
    } catch (err) {
      setProblem(problemText(err));
      setBusy(false);
    }
  };

  return (
    <>
      <section className="section" aria-labelledby="gate-unlock-heading">
        <h2 id="gate-unlock-heading" className="heading">
          {t("gate.unlock.title")}
        </h2>
        <p className="hint">{t("gate.unlock.hint", { role: name })}</p>
        <form onSubmit={(e) => void unlock(e)} noValidate>
          <Passphrase id="gate-pass" label={t("gate.passphrase")} value={pass} onChange={setPass} />
          <button type="submit" className="bracketed" disabled={busy}>
            {t("gate.unlock")}
          </button>
        </form>
        {busy && (
          <p className="status" role="status">
            {t("gate.working")}
          </p>
        )}
        {problem && (
          <p className="status status--error" role="alert">
            {problem}
          </p>
        )}
      </section>
      <details className="section">
        <summary>{t("gate.forget.title")}</summary>
        <p className="hint">{t("gate.forget.hint")}</p>
        <button type="button" className="link-button" onClick={() => void destroyRole(role)}>
          {t("gate.forget.delete")}
        </button>
      </details>
    </>
  );
}

/**
 * In the status bar, once unlocked: the vault's state, a way to lock it, and to download a backup.
 * Nothing while the role's vault is locked.
 */
export function VaultBar({ role }: { role: Role }) {
  const { t } = useProdT();
  const problemText = useProblemText();
  const state = useRoleState(role);
  const driveClient = useGoogleDrive(role);
  const [open, setOpen] = useState(false);
  const [pass, setPass] = useState("");
  const [where, setWhere] = useState<"file" | "drive">("file");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  if (state !== "open") return null;
  const toDrive = where === "drive" && driveClient !== null;

  const backup = (e: FormEvent) => {
    e.preventDefault();
    const v = unlockedVault(role);
    if (!v) return;
    if (pass.length < MIN_PASSPHRASE) {
      return setNote({ ok: false, text: t("vault.problem.weak", { detail: MIN_PASSPHRASE }) });
    }
    // Google's sign-in opens first, straight from the click, or the browser blocks its window.
    let signIn: Promise<GoogleToken> | null = null;
    if (toDrive) {
      try {
        signIn = googleSignIn(driveClient);
      } catch (err) {
        return setNote({ ok: false, text: problemText(err) });
      }
      // It may fail while the backup is still being encrypted: the await below reports it.
      signIn.catch(() => {});
    }
    setBusy(true);
    setNote(null);
    void (async () => {
      let token: GoogleToken | null = null;
      try {
        const file = await exportBackup(v, pass);
        const text = `${JSON.stringify(file, null, 2)}\n`;
        if (signIn) {
          token = await signIn;
          await new GoogleDriveStore(token.accessToken).save(backupName(role), text);
          setNote({ ok: true, text: t("drive.backup.done") });
        } else {
          downloadText(text, backupName(role));
          setNote({ ok: true, text: t("gate.backup.done") });
        }
        setPass("");
      } catch (err) {
        setNote({ ok: false, text: problemText(err) });
      } finally {
        if (token) void revokeGoogleToken(token.accessToken);
        setBusy(false);
      }
    })();
  };

  return (
    <span className="vault-bar" data-testid="vault-open">
      <Icon name="key-round" />
      <span aria-hidden="true">{t("shell.vault")}</span>
      <span className="visually-hidden">{t("gate.open", { role: t(`gate.role.${role}`) })}</span>
      <button
        type="button"
        className="link-button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {t(driveClient ? "drive.backup.title" : "gate.backup.title")}
      </button>
      <button type="button" className="link-button" onClick={() => lockRole(role)}>
        {t("gate.lock")}
      </button>
      {open && (
        <form className="vault-bar__backup popover" onSubmit={backup} noValidate>
          <p className="hint">{t("gate.backup.hint")}</p>
          {driveClient && (
            <fieldset className="field">
              <legend>{t("drive.where")}</legend>
              <label>
                <input
                  type="radio"
                  name="backup-where"
                  checked={where === "file"}
                  onChange={() => setWhere("file")}
                />{" "}
                {t("drive.where.file")}
              </label>
              <label>
                <input
                  type="radio"
                  name="backup-where"
                  checked={where === "drive"}
                  onChange={() => setWhere("drive")}
                />{" "}
                {t("drive.where.drive")}
              </label>
              <label className="muted">
                <input type="radio" name="backup-where" disabled /> {t("drive.where.dropbox")}
              </label>
              <label className="muted">
                <input type="radio" name="backup-where" disabled /> {t("drive.where.onedrive")}
              </label>
              {toDrive && <p className="hint">{t("drive.backup.hint")}</p>}
            </fieldset>
          )}
          <Passphrase
            id="backup-pass"
            label={t("gate.passphrase")}
            value={pass}
            onChange={setPass}
          />
          <button type="submit" className="bracketed" disabled={busy}>
            {t(toDrive ? "drive.backup" : "gate.backup")}
          </button>
          {busy && toDrive && (
            <p className="status" role="status">
              {t("drive.working")}
            </p>
          )}
          {note && (
            <p
              className={note.ok ? "status" : "status status--error"}
              role={note.ok ? "status" : "alert"}
            >
              {note.text}
            </p>
          )}
        </form>
      )}
    </span>
  );
}

/**
 * The role's page, behind its vault: the page shows only once the role's vault is unlocked, so
 * nothing the role keeps is read before its passphrase is given.
 */
export default function RoleGate({
  role,
  title,
  settings,
  children,
}: {
  role: Role;
  title: string;
  settings?: Settings;
  children: ReactNode;
}) {
  const { t } = useProdT();
  const state = useRoleState(role);
  // Unlocked, the vault's state and its controls are in the status bar (VaultBar).
  if (state === "open") return <>{children}</>;
  return (
    <div className="gate">
      <h1 className="title">{title}</h1>
      {state === "loading" && <p className="muted">{t("vault.opening")}</p>}
      {state === "unavailable" && (
        <p className="status status--error" role="alert">
          {t("vault.problem.unavailable", { detail: "" })}
        </p>
      )}
      {state === "none" && <CreateVault role={role} {...(settings ? { settings } : {})} />}
      {state === "locked" && <UnlockVault role={role} />}
    </div>
  );
}
