"use client";

import { useEffect } from "react";

export function SWRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    // Di development, service worker lama dapat menyajikan bundle usang
    // (gejala: tampilan "lama" muncul walau sudah hard refresh). Bersihkan
    // registrasi + cache PWA dan JANGAN daftar ulang saat development.
    if (process.env.NODE_ENV !== "production") {
      void (async () => {
        try {
          const registrations = await navigator.serviceWorker.getRegistrations();
          await Promise.all(registrations.map((reg) => reg.unregister()));
          if ("caches" in window) {
            const keys = await caches.keys();
            await Promise.all(
              keys
                .filter((key) => key.startsWith("pos-grosir-"))
                .map((key) => caches.delete(key))
            );
          }
        } catch (error) {
          console.error("Gagal membersihkan service worker development:", error);
        }
      })();
      return;
    }

    // Produksi: daftar SW, paksa cek pembaruan, dan pakai versi terbaru.
    const register = async () => {
      try {
        const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
        const reg = await navigator.serviceWorker.register(`${base}/sw.js`, {
          scope: `${base}/`,
          updateViaCache: "none",
        });
        await reg.update();
      } catch (error) {
        console.error("Service worker registration failed:", error);
      }
    };

    register();
  }, []);

  return null;
}
