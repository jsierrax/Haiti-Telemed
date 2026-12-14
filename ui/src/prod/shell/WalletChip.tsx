import { useState, useSyncExternalStore } from "react";
import { useProdT } from "../i18n";
import {
  connectWallet,
  currentConnection,
  pickedWallet,
  setConnection,
  subscribeConnection,
  subscribeWallets,
  toWalletError,
  type WalletError,
  wallets,
  walletsSnapshot,
} from "../wallet";

/** "mn_addr_undeployed1h3ss…96u7s": enough to recognise an address. */
export const shortAddress = (a: string) => (a.length > 24 ? `${a.slice(0, 18)}…${a.slice(-5)}` : a);

/**
 * The wallet, in the header: connected with its short address, a button to connect the wallet picked
 * last in the browser (else the first), or "No wallet" (a patient needs none). The full details stay on each page.
 */
export default function WalletChip({ networkId }: { networkId: string }) {
  const { t } = useProdT();
  useSyncExternalStore(subscribeWallets, walletsSnapshot);
  const connection = useSyncExternalStore(subscribeConnection, currentConnection);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<WalletError | null>(null);
  const found = wallets();

  if (connection) {
    return (
      <span
        className="pill pill--success"
        title={connection.addresses.unshielded}
        data-testid="wallet-chip"
      >
        <span className="pill__dot" aria-hidden="true" />
        <span className="visually-hidden">
          {t("shell.wallet.connected", { name: connection.wallet.name })}
        </span>
        <span className="mono" aria-hidden="true">
          {shortAddress(connection.addresses.unshielded)}
        </span>
      </span>
    );
  }
  const first = pickedWallet(found);
  if (!first) {
    return (
      <span className="pill" data-testid="wallet-chip">
        <span className="pill__dot" aria-hidden="true" />
        {t("shell.wallet.none")}
      </span>
    );
  }
  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      setConnection(await connectWallet(first.key, networkId));
    } catch (err) {
      setError(toWalletError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button
        type="button"
        className="pill"
        disabled={busy}
        onClick={() => void connect()}
        data-testid="wallet-chip"
      >
        <span className="pill__dot" aria-hidden="true" />
        {busy ? t("wallet.connecting") : t("shell.wallet.connect")}
      </button>
      {error && (
        <span className="status status--error" role="alert">
          {t(`wallet.problem.${error.problem}`, { detail: error.detail, network: networkId })}
        </span>
      )}
    </>
  );
}
