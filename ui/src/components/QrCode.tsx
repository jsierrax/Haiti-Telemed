import qrcode from "qrcode-generator";

/**
 * Case-insensitive Telesphoros structured QR payloads (patient card, clinic ID, researcher
 * request, or 64-hex pseudonym). All decoders normalize to lowercase, so encoding these in
 * UPPERCASE enables QR Alphanumeric mode (11 bits per 2 chars instead of 16), shrinking a
 * 134-char patient card from 49×49 down to 37×37 modules for much faster phone scanning.
 */
const CASE_INSENSITIVE_CODE =
  /^(?:tpc1\.[0-9a-f]{64}\.[0-9a-f]{64}|tsr1\.[0-9a-f]{64}\.[0-9a-f]{64}|tsc1\.[0-9a-f]{64}|tsp1\.[0-9a-f]{64}|[0-9a-f]{64})$/i;
const QR_ALPHANUMERIC = /^[0-9A-Z $%*+\-./:]+$/;

export function encodeQrPayload(value: string): {
  data: string;
  mode: "Alphanumeric" | "Byte";
} {
  if (CASE_INSENSITIVE_CODE.test(value)) {
    return { data: value.toUpperCase(), mode: "Alphanumeric" };
  }
  if (QR_ALPHANUMERIC.test(value)) {
    return { data: value, mode: "Alphanumeric" };
  }
  return { data: value, mode: "Byte" };
}

/**
 * A QR code drawn as SVG cells: always dark on light, whatever the light / night mode, since many
 * phone scanners can't read an inverted code. Defaults to error-correction level "L" (best density
 * for clean screen-to-camera scanning on basic phones) and QR Alphanumeric mode when possible.
 * Built from the library's grid rather than its HTML string, so nothing is injected into the page.
 */
export default function QrCode({
  value,
  label,
  errorCorrection = "L",
  className,
}: {
  value: string;
  label: string;
  errorCorrection?: "L" | "M" | "Q" | "H";
  className?: string;
}) {
  const { data, mode } = encodeQrPayload(value);
  const qr = qrcode(0, errorCorrection);
  qr.addData(data, mode);
  qr.make();
  const count = qr.getModuleCount();
  const margin = 4;
  const size = count + margin * 2;
  let path = "";
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) path += `M${col + margin} ${row + margin}h1v1h-1z`;
    }
  }
  return (
    <svg
      className={className ? `qr ${className}` : "qr"}
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} className="qr__background" />
      <path d={path} className="qr__cells" />
    </svg>
  );
}
