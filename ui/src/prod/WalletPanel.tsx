import { useState, useSyncExternalStore } from "react";
import { useProdT } from "./i18n";
import {
  connectWallet,
  currentConnection,
  pickedWallet,
  pickWallet,
  setConnection,
  subscribeConnection,
  subscribeWallets,
  toWalletError,
  type WalletError,
  wallets,
  walletsSnapshot,
} from "./wallet";

/** Reconnects the current (or last-picked) wallet without leaving the page or losing a form. */
export function ReconnectWalletButton({
  networkId,
  className = "bracketed",
  onReconnected,
}: {
  networkId: string;
  className?: string;
  onReconnected?: () => void;
}) {
  const { t } = useProdT();
  useSyncExternalStore(subscribeWallets, walletsSnapshot);
  const connection = useSyncExternalStore(subscribeConnection, currentConnection);
  const [busy, setBusy] = useState(false);
  const [reconnected, setReconnected] = useState(false);
  const [error, setError] = useState<WalletError | null>(null);
  const found = wallets();
  const target = connection?.wallet.key ?? pickedWallet(found)?.key ?? null;
  if (!target) return null;

  const reconnect = async () => {
    setBusy(true);
    setError(null);
    setReconnected(false);
    try {
      setConnection(await connectWallet(target, networkId));
      setReconnected(true);
      onReconnected?.();
    } catch (err) {
      setError(toWalletError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className={className} disabled={busy} onClick={() => void reconnect()}>
        {busy ? t("wallet.connecting") : t("wallet.reconnect")}
      </button>
      {reconnected && (
        <span className="status" role="status">
          {" "}
          {t("wallet.reconnected")}
        </span>
      )}
      {error && (
        <span className="status status--error" role="alert">
          {" "}
          {t(`wallet.problem.${error.problem}`, { detail: error.detail, network: networkId })}
        </span>
      )}
    </>
  );
}

/**
 * The wallet in this browser: connect it on the page's network, see its addresses, or forget it.
 * One Connect button; with several wallets in the browser, a list picks which one it connects.
 */
export default function WalletPanel({ networkId }: { networkId: string }) {
  const { t } = useProdT();
  useSyncExternalStore(subscribeWallets, walletsSnapshot);
  const connection = useSyncExternalStore(subscribeConnection, currentConnection);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<WalletError | null>(null);
  const found = wallets();
  const [choice, setChoice] = useState<string | null>(null);
  const chosen = found.find((w) => w.key === choice) ?? pickedWallet(found);

  const connect = async (key: string) => {
    setBusy(true);
    setError(null);
    pickWallet(key);
    try {
      setConnection(await connectWallet(key, networkId));
    } catch (err) {
      setError(toWalletError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="section" aria-labelledby="wallet-heading">
      <h2 id="wallet-heading" className="heading">
        {t("wallet.title")}
      </h2>

      {connection ? (
        <>
          <p>
            {t("wallet.connected")} <strong>{connection.wallet.name}</strong>
          </p>
          <div className="actions-row">
            <button
              type="button"
              className="bracketed"
              disabled={busy}
              onClick={() => void connect(connection.wallet.key)}
            >
              {busy ? t("wallet.connecting") : t("wallet.reconnect")}
            </button>
            <button type="button" className="bracketed" onClick={() => setConnection(null)}>
              {t("wallet.forget")}
            </button>
          </div>
          <p className="hint">{t("wallet.forgetHint")}</p>
          <details className="wallet-details" data-testid="wallet-details">
            <summary>{t("wallet.details")}</summary>
            <dl className="kv kv--grid">
              <div>
                <dt>{t("wallet.unshielded")}</dt>
                <dd>
                  <code className="break" data-testid="wallet-unshielded">
                    {connection.addresses.unshielded}
                  </code>
                </dd>
              </div>
              <div>
                <dt>{t("wallet.shielded")}</dt>
                <dd>
                  <code className="break">{connection.addresses.shielded}</code>
                </dd>
              </div>
              <div>
                <dt>{t("wallet.dust")}</dt>
                <dd>
                  <code className="break">{connection.addresses.dust}</code>
                </dd>
              </div>
              <div>
                <dt>{t("wallet.indexer")}</dt>
                <dd>
                  <code className="break">{connection.config.indexerUri}</code>
                </dd>
              </div>
            </dl>
          </details>
        </>
      ) : !chosen ? (
        <p className="muted">{t("wallet.none")}</p>
      ) : (
        <div className="role wallet-pick">
          {found.length === 1 ? (
            <span>
              {t("wallet.choose")} <strong>{chosen.name}</strong>
            </span>
          ) : (
            <label>
              {t("wallet.choose")}{" "}
              <select
                value={chosen.key}
                disabled={busy}
                onChange={(e) => setChoice(e.target.value)}
              >
                {found.map((w) => (
                  <option key={w.key} value={w.key}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
          )}{" "}
          <button
            type="button"
            className="bracketed"
            disabled={busy}
            onClick={() => void connect(chosen.key)}
          >
            {busy ? t("wallet.connecting") : t("wallet.connect")}
          </button>
        </div>
      )}

      {error && (
        <p className="status status--error" role="alert">
          {t(`wallet.problem.${error.problem}`, { detail: error.detail, network: networkId })}
        </p>
      )}
    </section>
  );
}
