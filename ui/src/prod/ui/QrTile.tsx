import { useEffect, useState } from "react";
import QrCode from "../../components/QrCode";
import { useProdT } from "../i18n";
import CopyButton from "./CopyButton";

/**
 * Interactive QR code wrapper: clicking/tapping the QR (or its Enlarge button) opens a full-screen,
 * pure-white high-contrast modal sized for budget phone cameras.
 */
export function ZoomableQr({
  value,
  label,
  className,
}: {
  value: string;
  label: string;
  className?: string;
}) {
  const { t } = useProdT();
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (!zoomed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoomed(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomed]);

  return (
    <div className="qr-box">
      <button
        type="button"
        className="qr-trigger"
        onClick={() => setZoomed(true)}
        aria-label={`${label} — ${t("qr.enlarge")}`}
      >
        <QrCode value={value} label={label} {...(className ? { className } : {})} />
      </button>
      <button type="button" className="bracketed qr-enlarge-btn" onClick={() => setZoomed(true)}>
        {t("qr.enlarge")}
      </button>
      {zoomed && (
        <div className="qr-modal" role="dialog" aria-modal="true" aria-label={label}>
          <button
            type="button"
            className="qr-modal__backdrop"
            aria-hidden="true"
            tabIndex={-1}
            onClick={() => setZoomed(false)}
          />
          <div className="qr-modal__card">
            <QrCode value={value} label={label} className="qr--fullscreen" />
            <button
              type="button"
              className="button button--primary qr-modal__close"
              onClick={() => setZoomed(false)}
            >
              {t("qr.close")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A QR code on a white tile (dark cells on white, in both themes), with its text and copy. */
export default function QrTile({
  value,
  label,
  caption,
  showText = true,
  testId,
  textTestId,
}: {
  value: string;
  label: string;
  caption?: string;
  showText?: boolean;
  testId?: string;
  /** A test ID on the text itself. */
  textTestId?: string;
}) {
  return (
    <div className="qr-tile" data-testid={testId}>
      <ZoomableQr value={value} label={label} />
      <div className="qr-tile__side">
        {caption && <p className="hint">{caption}</p>}
        {showText && (
          <div className="qr-tile__text">
            <code className="mono" data-testid={textTestId}>
              {value}
            </code>
            <CopyButton text={value} />
          </div>
        )}
      </div>
    </div>
  );
}
