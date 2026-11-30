"use client";

// Status jaringan browser — dipakai topbar, kasir, dan loop sinkronisasi.

import { useEffect, useState } from "react";

export function useOnlineStatus(): boolean {
  // Awal SSR = online; nilai sebenarnya dibaca setelah mount untuk menghindari
  // perbedaan markup server/client (hydration mismatch).
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  return online;
}
