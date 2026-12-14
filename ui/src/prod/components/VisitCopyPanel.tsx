import type { VisitBundle } from "@telesphoros/backend/storage/bundle";
import { useMemo, useState } from "react";
import { useProdT } from "../i18n";
import CopyButton from "../ui/CopyButton";
import { ZoomableQr } from "../ui/QrTile";
import { MIN_PASSPHRASE } from "../vault";
import { encodeCopy, encryptCopyWithPassphrase, generatePassphrase, sealCopy } from "../visitCopy";

type Way = "qr" | "file" | "iagon";

function triggerDownload(text: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * How the clinic hands the patient their copy of the visit: a QR code by default, an encrypted
 * file, or Iagon (not available yet). When the clinic has the patient's per-clinic public key
 * (`encPub`, from their card), both the QR code and the file are encrypted automatically for that
 * patient. For older visits without `encPub`, file export encrypts with a one-time passphrase.
 */
export default function VisitCopyPanel({
  bundle,
  encPub,
}: {
  bundle: VisitBundle;
  encPub?: string | null;
}) {
  const { t } = useProdT();
  const [way, setWay] = useState<Way>("qr");
  const [passphrase, setPassphrase] = useState("");
  const [passProblem, setPassProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const qrText = useMemo(
    () => (encPub ? sealCopy(bundle, encPub) : encodeCopy(bundle)),
    [bundle, encPub],
  );
  const fileName =
    `visit-${bundle.visit.visitDate}-${bundle.visit.patient.syntheticId}.json`.replace(
      /[^\w.-]/g,
      "_",
    );

  const download = async () => {
    if (encPub) {
      triggerDownload(sealCopy(bundle, encPub), fileName);
      return;
    }
    const pass = passphrase.trim();
    if (pass.length < MIN_PASSPHRASE) {
      setPassProblem(t("copy.passphraseWeak", { min: MIN_PASSPHRASE }));
      return;
    }
    setPassProblem(null);
    setBusy(true);
    try {
      const encrypted = await encryptCopyWithPassphrase(bundle, pass);
      triggerDownload(encrypted, fileName);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="section" aria-labelledby="copy-heading">
      <h2 id="copy-heading" className="heading">
        {t("copy.title")}
      </h2>
      <p className="hint">{t("copy.hint")}</p>
      <fieldset className="choices">
        <legend className="label">{t("copy.how")}</legend>
        {(["qr", "file", "iagon"] as const).map((w) => (
          <label key={w} className="choice">
            <input
              type="radio"
              name="copy-way"
              value={w}
              checked={way === w}
              disabled={w === "iagon"}
              onChange={() => setWay(w)}
            />{" "}
            {t(`copy.way.${w}`)}
          </label>
        ))}
      </fieldset>

      {way === "qr" && (
        <div className="card-box" data-testid="copy-qr">
          <ZoomableQr value={qrText} label={t("copy.qrLabel")} className="qr--large" />
          <p className="notice" role="note">
            {encPub ? t("copy.qrEncrypted") : t("copy.qrWarning")}
          </p>
        </div>
      )}
      {way === "file" && (
        <>
          <p className="notice" role="note">
            {encPub ? t("copy.fileEncrypted") : t("copy.filePassphraseHint")}
          </p>
          {!encPub && (
            <div className="field">
              <label htmlFor="copy-passphrase">{t("copy.passphrase")}</label>
              <div className="actions-row">
                <input
                  id="copy-passphrase"
                  className="input--wide"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={passphrase}
                  onChange={(e) => {
                    setPassphrase(e.target.value);
                    if (passProblem) setPassProblem(null);
                  }}
                />
                <button
                  type="button"
                  className="bracketed"
                  onClick={() => {
                    setPassphrase(generatePassphrase());
                    setPassProblem(null);
                  }}
                >
                  {t("copy.generate")}
                </button>
                {passphrase.trim() !== "" && (
                  <CopyButton text={passphrase.trim()} label={t("copy.passphrase")} />
                )}
              </div>
              {passProblem && (
                <span className="field__error" role="alert">
                  {passProblem}
                </span>
              )}
            </div>
          )}
          <button
            type="button"
            className="bracketed"
            disabled={busy}
            onClick={() => void download()}
          >
            {busy ? t("copy.encrypting") : t("copy.download")}
          </button>
        </>
      )}
    </section>
  );
}
