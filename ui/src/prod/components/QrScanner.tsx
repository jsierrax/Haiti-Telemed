import jsQR from "jsqr";
import { useEffect, useRef, useState } from "react";
import { useProdT } from "../i18n";

type Problem = "denied" | "none" | "failed";

type DetectedBarcode = { rawValue?: string };
type NativeBarcodeDetector = {
  detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]>;
};
type NativeBarcodeDetectorCtor = {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
  getSupportedFormats?: () => Promise<string[]>;
};
type CameraCapabilities = MediaTrackCapabilities & {
  focusMode?: string[];
  torch?: boolean;
};
type CameraConstraintSet = MediaTrackConstraintSet & {
  focusMode?: string;
  torch?: boolean;
};

const SCAN_INTERVAL_MS = 120;
const MAX_FALLBACK_DIM = 800;

async function createNativeDetector(): Promise<NativeBarcodeDetector | null> {
  const Ctor = (globalThis as { BarcodeDetector?: NativeBarcodeDetectorCtor }).BarcodeDetector;
  if (!Ctor) return null;
  try {
    if (Ctor.getSupportedFormats) {
      const formats = await Ctor.getSupportedFormats();
      if (!formats.includes("qr_code")) return null;
    }
    return new Ctor({ formats: ["qr_code"] });
  } catch {
    return null;
  }
}

/**
 * Scans a QR code with the device's camera (the back one on a phone). Prefers the browser's
 * native hardware-accelerated BarcodeDetector (available in Chrome on Android) and falls back
 * to throttled jsQR with alternating center-crop and full-frame passes so budget phones stay
 * responsive and keep autofocus active. Nothing from the camera leaves the device.
 */
export default function QrScanner({
  onText,
  onCancel,
}: {
  onText: (text: string) => void;
  onCancel: () => void;
}) {
  const { t } = useProdT();
  const video = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const done = useRef(onText);
  done.current = onText;

  const toggleTorch = async () => {
    const track = trackRef.current;
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as CameraConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchAvailable(false);
    }
  };

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let pass = 0;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const finish = (text: string) => {
      if (stopped) return;
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      for (const track of stream?.getTracks() ?? []) track.stop();
      trackRef.current = null;
      done.current(text);
    };

    const decodeWithJsQr = (v: HTMLVideoElement): string | null => {
      if (!ctx) return null;
      const vw = v.videoWidth;
      const vh = v.videoHeight;
      const useCenterCrop = pass % 2 === 1 && Math.min(vw, vh) >= 360;
      let sx = 0;
      let sy = 0;
      let sw = vw;
      let sh = vh;
      if (useCenterCrop) {
        const side = Math.round(Math.min(vw, vh) * 0.72);
        sx = Math.round((vw - side) / 2);
        sy = Math.round((vh - side) / 2);
        sw = side;
        sh = side;
      }
      const scale = Math.min(1, MAX_FALLBACK_DIM / Math.max(sw, sh));
      const dw = Math.max(1, Math.round(sw * scale));
      const dh = Math.max(1, Math.round(sh * scale));
      if (canvas.width !== dw || canvas.height !== dh) {
        canvas.width = dw;
        canvas.height = dh;
      }
      ctx.drawImage(v, sx, sy, sw, sh, 0, 0, dw, dh);
      const image = ctx.getImageData(0, 0, dw, dh);
      const code = jsQR(image.data, dw, dh, {
        inversionAttempts: pass % 4 === 3 ? "attemptBoth" : "dontInvert",
      });
      return code?.data || null;
    };

    let detector: NativeBarcodeDetector | null = null;

    const scheduleNext = () => {
      if (stopped) return;
      timer = setTimeout(() => void tick(), SCAN_INTERVAL_MS);
    };

    const tick = async () => {
      if (stopped) return;
      const v = video.current;
      if (v && v.readyState >= v.HAVE_ENOUGH_DATA && v.videoWidth > 0) {
        pass += 1;
        if (detector) {
          try {
            const hits = await detector.detect(v);
            const value = hits.find((h) => h.rawValue)?.rawValue;
            if (value) return finish(value);
          } catch {
            detector = null;
          }
        }
        if (!detector || pass % 3 === 0) {
          const decoded = decodeWithJsQr(v);
          if (decoded) return finish(decoded);
        }
      }
      scheduleNext();
    };

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) return setProblem("none");
      detector = await createNativeDetector();
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch (firstErr) {
        const firstName = (firstErr as { name?: string }).name;
        if (firstName === "OverconstrainedError") {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { facingMode: "environment" },
              audio: false,
            });
          } catch (err) {
            const name = (err as { name?: string }).name;
            return setProblem(
              name === "NotAllowedError" ? "denied" : name === "NotFoundError" ? "none" : "failed",
            );
          }
        } else {
          return setProblem(
            firstName === "NotAllowedError"
              ? "denied"
              : firstName === "NotFoundError"
                ? "none"
                : "failed",
          );
        }
      }
      if (stopped || !video.current) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      const track = stream.getVideoTracks()[0] ?? null;
      trackRef.current = track;
      if (track && typeof track.getCapabilities === "function") {
        try {
          const caps = track.getCapabilities() as CameraCapabilities;
          if (caps.focusMode?.includes("continuous")) {
            await track.applyConstraints({
              advanced: [{ focusMode: "continuous" } as CameraConstraintSet],
            });
          }
          if (caps.torch === true && !stopped) {
            setTorchAvailable(true);
          }
        } catch {
          // Optional camera capability; ignore on devices that reject advanced constraints.
        }
      }
      video.current.srcObject = stream;
      await video.current.play().catch(() => {});
      scheduleNext();
    })();

    return () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      for (const track of stream?.getTracks() ?? []) track.stop();
      trackRef.current = null;
    };
  }, []);

  return (
    <div className="scanner">
      {problem ? (
        <p className="status status--error" role="alert">
          {t(`scan.problem.${problem}`)}
        </p>
      ) : (
        <>
          <div className="scanner__stage">
            <video
              ref={video}
              className="scanner__video"
              muted
              playsInline
              aria-label={t("scan.view")}
            />
            <div className="scanner__frame" aria-hidden="true" />
          </div>
          <p className="hint" role="status">
            {t("scan.aim")}
          </p>
        </>
      )}
      <div className="actions-row">
        {torchAvailable && !problem && (
          <button
            type="button"
            className="bracketed"
            aria-pressed={torchOn}
            onClick={() => void toggleTorch()}
          >
            {t(torchOn ? "scan.torch.off" : "scan.torch.on")}
          </button>
        )}
        <button type="button" className="bracketed" onClick={onCancel}>
          {t("scan.cancel")}
        </button>
      </div>
    </div>
  );
}
