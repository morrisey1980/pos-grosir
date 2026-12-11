"use client";

// Pemindai barcode lewat kamera perangkat.
// - BarcodeDetector bila tersedia (Chrome/Android), fallback ke ZXing (iOS/Safari).
// - @zxing/browser diimpor dinamis agar tidak membebani bundle awal.
// - Semua stream/timer dihentikan saat modal ditutup atau komponen unmount.

import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import {
  FULLSCREEN_EVENTS,
  exitFullscreen,
  getFullscreenElement,
  requestElementFullscreen,
  supportsFullscreen,
} from "@/lib/fullscreen";
import {
  formatCameraLabel,
  isPlausibleScan,
  normalizeScanCode,
  pickPreferredCamera,
} from "@/lib/barcode";

interface CameraScannerProps {
  open: boolean;
  onClose: () => void;
  onDetected: (code: string) => void;
}

interface VideoDevice {
  deviceId: string;
  label: string;
}

interface ScannerControls {
  stop: () => void;
}

type Status = "idle" | "loading" | "ready" | "error";

const DETECT_INTERVAL_MS = 250;
const BARCODE_FORMATS = [
  "ean_13",
  "ean_8",
  "code_128",
  "code_39",
  "upc_a",
  "upc_e",
  "itf",
  "qr_code",
];

function cameraErrorMessage(cause: unknown): string {
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return "Kamera butuh HTTPS.";
  }
  const name =
    cause !== null && typeof cause === "object" && "name" in cause
      ? String((cause as { name?: unknown }).name)
      : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Izin kamera ditolak. Aktifkan izin kamera di browser.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "Kamera tidak ditemukan.";
  }
  return "Kamera tidak dapat dimulai. Coba pilih kamera lain.";
}

export function CameraScanner({ open, onClose, onDetected }: CameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const controlsRef = useRef<ScannerControls | null>(null);
  const timerRef = useRef<number | null>(null);
  const firedRef = useRef(false);
  // Token generasi: hasil async dari sesi kamera lama diabaikan.
  const generationRef = useRef(0);
  const onDetectedRef = useRef(onDetected);

  const [devices, setDevices] = useState<VideoDevice[]>([]);
  const [deviceId, setDeviceId] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  // `fsActive` = Fullscreen API native; `immersive` = fallback CSS penuh layar
  // untuk browser tanpa API elemen (mis. iPhone Safari).
  const [fsActive, setFsActive] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const expanded = fsActive || immersive;

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  // Sinkronkan status fullscreen native; keluar native mereset kedua mode.
  useEffect(() => {
    const sync = () => {
      const element = getFullscreenElement(document);
      const shell = shellRef.current;
      const withinShell =
        element !== null &&
        shell !== null &&
        (element === shell || (element instanceof Node && shell.contains(element)));
      setFsActive(withinShell);
      if (!withinShell) setImmersive(false);
    };
    sync();
    FULLSCREEN_EVENTS.forEach((event) => document.addEventListener(event, sync));
    return () =>
      FULLSCREEN_EVENTS.forEach((event) => document.removeEventListener(event, sync));
  }, []);

  // Mode immersive: kunci scroll body, pulihkan saat keluar / unmount.
  useEffect(() => {
    if (!immersive) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [immersive]);

  const stopAll = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    try {
      controlsRef.current?.stop();
    } catch {
      // Kontrol ZXing bisa sudah berhenti sendiri.
    }
    controlsRef.current = null;
    const stream = streamRef.current;
    streamRef.current = null;
    stream?.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Abaikan track yang sudah berakhir.
      }
    });
  }, []);

  const listDevices = useCallback(async () => {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all
      .filter((device) => device.kind === "videoinput")
      .map((device) => ({ deviceId: device.deviceId, label: device.label }));
  }, []);

  const handleDetected = useCallback(
    (raw: string) => {
      const code = normalizeScanCode(raw);
      if (!isPlausibleScan(code) || firedRef.current) return;
      firedRef.current = true;
      try {
        navigator.vibrate?.(60);
      } catch {
        // Vibration API tidak wajib ada.
      }
      stopAll();
      setStatus("idle");
      onDetectedRef.current(code);
    },
    [stopAll]
  );

  const startDetection = useCallback(
    (stream: MediaStream, video: HTMLVideoElement, generation: number) => {
      type BarcodeDetectorLike = {
        detect: (source: CanvasImageSource) => Promise<Array<{ rawValue?: string }>>;
      };
      type BarcodeDetectorCtor = new (options?: unknown) => BarcodeDetectorLike;
      const DetectorCtor = (
        window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }
      ).BarcodeDetector;

      if (typeof DetectorCtor === "function") {
        let detector: BarcodeDetectorLike | null = null;
        try {
          detector = new DetectorCtor({ formats: BARCODE_FORMATS });
        } catch {
          detector = null;
        }

        if (detector) {
          const activeDetector = detector;
          const tick = async () => {
            if (generation !== generationRef.current) return;
            try {
              const results = await activeDetector.detect(video);
              if (generation !== generationRef.current) return;
              const text = results[0]?.rawValue;
              if (text) {
                handleDetected(text);
                return;
              }
            } catch {
              // Frame belum siap / video berhenti; coba lagi pada tick berikut.
            }
            if (generation !== generationRef.current) return;
            timerRef.current = window.setTimeout(tick, DETECT_INTERVAL_MS);
          };
          timerRef.current = window.setTimeout(tick, DETECT_INTERVAL_MS);
          return;
        }
      }

      // Fallback ZXing (mis. iOS Safari tanpa BarcodeDetector).
      void (async () => {
        try {
          const { BrowserMultiFormatReader } = await import("@zxing/browser");
          if (generation !== generationRef.current) return;
          const reader = new BrowserMultiFormatReader();
          const controls = await reader.decodeFromStream(stream, video, (result) => {
            if (generation !== generationRef.current) return;
            if (result) handleDetected(result.getText());
          });
          if (generation !== generationRef.current) {
            controls.stop();
            return;
          }
          controlsRef.current = controls;
        } catch {
          if (generation === generationRef.current) {
            setError("Kamera aktif, tetapi pemindai barcode gagal dimuat.");
            setStatus("error");
          }
        }
      })();
    },
    [handleDetected]
  );

  const startCamera = useCallback(
    async (targetDeviceId: string) => {
      const generation = ++generationRef.current;
      stopAll();
      firedRef.current = false;
      setStatus("loading");
      setError(null);
      setTorchSupported(false);
      setTorchOn(false);
      setDeviceId(targetDeviceId);

      if (typeof window === "undefined" || !window.isSecureContext) {
        setError("Kamera butuh HTTPS.");
        setStatus("error");
        return;
      }

      const mediaDevices = navigator.mediaDevices;
      if (!mediaDevices?.getUserMedia) {
        setError("Kamera tidak didukung browser ini.");
        setStatus("error");
        return;
      }

      let stream: MediaStream;
      try {
        stream = await mediaDevices.getUserMedia({
          video: targetDeviceId
            ? { deviceId: { exact: targetDeviceId } }
            : { facingMode: { ideal: "environment" } },
          audio: false,
        });
      } catch (cause) {
        if (generation !== generationRef.current) return;
        setError(cameraErrorMessage(cause));
        setStatus("error");
        return;
      }

      if (generation !== generationRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) {
        stopAll();
        return;
      }

      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        // autoPlay + muted seharusnya cukup; abaikan kegagalan play.
      }
      if (generation !== generationRef.current) return;

      const track = stream.getVideoTracks()[0];
      try {
        const capabilities = track?.getCapabilities?.() as
          | (MediaTrackCapabilities & { torch?: boolean })
          | undefined;
        setTorchSupported(Boolean(capabilities?.torch));
      } catch {
        setTorchSupported(false);
      }

      setStatus("ready");
      startDetection(stream, video, generation);

      // Label device baru terisi setelah izin diberikan.
      try {
        const list = await listDevices();
        if (generation !== generationRef.current) return;
        if (list.length > 0) setDevices(list);
      } catch {
        // Daftar awal (tanpa label) tetap dipakai.
      }
    },
    [listDevices, startDetection, stopAll]
  );

  // Mulai saat modal dibuka; hentikan semua saat ditutup / unmount.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setDevices([]);
    setDeviceId("");
    setStatus("loading");
    setError(null);

    void (async () => {
      if (!window.isSecureContext) {
        setError("Kamera butuh HTTPS.");
        setStatus("error");
        return;
      }
      try {
        const list = await listDevices();
        if (cancelled) return;
        setDevices(list);
        await startCamera(pickPreferredCamera(list));
      } catch (cause) {
        if (cancelled) return;
        setError(cameraErrorMessage(cause));
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      generationRef.current += 1;
      stopAll();
      void exitFullscreen(document).catch(() => {});
      setFsActive(false);
      setImmersive(false);
    };
  }, [open, listDevices, startCamera, stopAll]);

  // Bersih-bersih terakhir saat unmount (termasuk StrictMode dev).
  useEffect(
    () => () => {
      generationRef.current += 1;
      stopAll();
      void exitFullscreen(document).catch(() => {});
    },
    [stopAll]
  );

  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  }, [torchOn]);

  const retry = useCallback(() => {
    void startCamera(deviceId || pickPreferredCamera(devices));
  }, [deviceId, devices, startCamera]);

  const exitScannerFullscreen = useCallback(async () => {
    try {
      await exitFullscreen(document);
    } catch {
      // Browser bisa menolak bila fullscreen sudah berakhir.
    }
    setFsActive(false);
    setImmersive(false);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (fsActive || immersive) {
      await exitScannerFullscreen();
      return;
    }
    const shell = shellRef.current;
    if (!shell || !supportsFullscreen(document)) {
      setImmersive(true);
      return;
    }
    try {
      await requestElementFullscreen(shell);
    } catch {
      setImmersive(true);
    }
  }, [fsActive, immersive, exitScannerFullscreen]);

  return (
    <Modal open={open} onClose={onClose} title="Scan Barcode (Kamera)" width="max-w-xl">
      <div
        ref={shellRef}
        className={expanded ? "fixed inset-0 z-[80] flex flex-col bg-black" : "space-y-3"}
      >
        <div
          className={
            expanded
              ? "relative flex min-h-0 flex-1 flex-col bg-black"
              : "relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-black"
          }
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            aria-label="Pratinjau kamera"
            className={
              expanded
                ? "min-h-0 w-full flex-1 object-contain"
                : "h-full w-full object-cover"
            }
          />
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="h-2/3 w-4/5 rounded-lg border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.3)]" />
          </div>
          {status !== "ready" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-900/75 px-5 text-center">
              {status === "error" ? (
                <>
                  <p className="text-sm font-bold text-white">{error}</p>
                  <button
                    type="button"
                    onClick={retry}
                    className="min-h-11 rounded-lg bg-white px-4 text-sm font-extrabold text-slate-900 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
                  >
                    Coba lagi
                  </button>
                </>
              ) : (
                <p className="text-sm font-semibold text-white" role="status">
                  Menyiapkan kamera…
                </p>
              )}
            </div>
          )}
          {expanded && (
            <button
              type="button"
              onClick={() => void exitScannerFullscreen()}
              aria-label="Keluar layar penuh"
              className="absolute right-3 top-3 z-10 inline-flex min-h-11 min-w-11 items-center justify-center rounded-full bg-slate-900/70 px-3 text-lg font-bold text-white hover:bg-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <span aria-hidden>✕</span>
            </button>
          )}
        </div>

        <div
          className={
            expanded ? "shrink-0 space-y-3 bg-slate-900/85 p-3" : "space-y-3"
          }
        >
          <label className="block">
            <span
              className={`mb-1 block text-sm font-bold ${
                expanded ? "text-slate-100" : "text-slate-800"
              }`}
            >
              Kamera
            </span>
            <select
              value={deviceId}
              onChange={(event) => void startCamera(event.target.value)}
              disabled={devices.length === 0}
              className="min-h-12 w-full rounded-xl border-2 border-slate-300 bg-white px-3 text-base font-semibold text-slate-900 focus:border-blue-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-blue-100 disabled:bg-slate-100 disabled:text-slate-500"
            >
              <option value="">Kamera default</option>
              {devices.map((device, index) => (
                <option key={device.deviceId || `camera-${index}`} value={device.deviceId}>
                  {formatCameraLabel(device.label, index)}
                </option>
              ))}
            </select>
          </label>

          <div className="flex flex-wrap items-center gap-2">
            {torchSupported && (
              <button
                type="button"
                onClick={() => void toggleTorch()}
                aria-pressed={torchOn}
                className={[
                  "inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-bold focus:outline-none focus-visible:ring-2",
                  torchOn
                    ? "border-amber-400 bg-amber-100 text-amber-900"
                    : expanded
                      ? "border-white/30 bg-white/10 text-white hover:bg-white/20"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
                  expanded ? "focus-visible:ring-white" : "focus-visible:ring-blue-600",
                ].join(" ")}
              >
                <span aria-hidden>🔦</span>
                Senter {torchOn ? "aktif" : "mati"}
              </button>
            )}
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={expanded ? "Keluar dari layar penuh" : "Layar penuh"}
              aria-pressed={expanded}
              className={[
                "inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-bold focus:outline-none focus-visible:ring-2",
                expanded
                  ? "border-white/30 bg-white/10 text-white hover:bg-white/20 focus-visible:ring-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50 focus-visible:ring-blue-600",
              ].join(" ")}
            >
              <span aria-hidden className="text-base leading-none">
                ⛶
              </span>
              {expanded ? "Keluar layar penuh" : "Layar penuh"}
            </button>
            <p
              className={`min-w-0 flex-1 text-xs font-semibold leading-relaxed sm:text-sm ${
                expanded ? "text-slate-300" : "text-slate-600"
              }`}
            >
              Arahkan barcode ke dalam bingkai. Setelah terbaca, kamera berhenti dan barang langsung
              masuk keranjang.
            </p>
          </div>
        </div>
      </div>
    </Modal>
  );
}
