"use client";

// Tombol fullscreen untuk layar aplikasi (seluruh `document.documentElement`).
// Render null saat SSR / browser tanpa Fullscreen API agar header tetap rapi.

import { useCallback, useEffect, useState } from "react";
import {
  FULLSCREEN_EVENTS,
  exitFullscreen,
  getFullscreenElement,
  requestElementFullscreen,
  supportsFullscreen,
} from "@/lib/fullscreen";

interface FullscreenButtonProps {
  className?: string;
}

export function FullscreenButton({ className = "" }: FullscreenButtonProps) {
  const [mounted, setMounted] = useState(false);
  const [supported, setSupported] = useState(false);
  const [active, setActive] = useState(false);

  useEffect(() => {
    setMounted(true);
    const ok = supportsFullscreen(document);
    setSupported(ok);
    if (!ok) return;

    const sync = () => setActive(getFullscreenElement(document) !== null);
    sync();
    FULLSCREEN_EVENTS.forEach((event) => document.addEventListener(event, sync));
    return () =>
      FULLSCREEN_EVENTS.forEach((event) => document.removeEventListener(event, sync));
  }, []);

  const toggle = useCallback(async () => {
    try {
      if (getFullscreenElement(document) !== null) {
        await exitFullscreen(document);
      } else {
        await requestElementFullscreen(document.documentElement);
      }
    } catch {
      // Ditolak browser (mis. bukan gesture pengguna) — biarkan state apa adanya.
    }
  }, []);

  if (!mounted || !supported) return null;

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      aria-label={active ? "Keluar dari layar penuh" : "Layar penuh"}
      aria-pressed={active}
      className={[
        "inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-200 px-2.5 py-2 text-slate-600 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600",
        className,
      ].join(" ")}
    >
      <span aria-hidden className="text-base leading-none">
        ⛶
      </span>
    </button>
  );
}
