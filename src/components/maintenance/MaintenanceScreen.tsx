"use client";

// Layar penuh saat maintenance aktif untuk role non-MASTER.
// TIDAK menampilkan alasan/detail — server pun meredaksi field tersebut.

import { useCallback, useState } from "react";
import { apiPatch, errorMessage } from "@/lib/api/client";
import { useSession } from "@/components/auth/SessionProvider";
import { usePermissions } from "@/hooks/usePermissions";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { ErrorBanner } from "@/components/ui/Layout";

export function MaintenanceScreen() {
  const { refresh, logout } = useSession();
  const { can } = usePermissions();
  const toast = useToast();

  const [retrying, setRetrying] = useState(false);
  const [disabling, setDisabling] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Hanya pemegang maintenance.manage (OWNER/MASTER) yang boleh mematikan.
  // MASTER tidak pernah melihat layar ini; praktisnya hanya OWNER.
  const canManage = can("maintenance.manage");

  const retry = useCallback(async () => {
    setRetrying(true);
    setError(null);
    try {
      await refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRetrying(false);
    }
  }, [refresh]);

  const disable = useCallback(async () => {
    setDisabling(true);
    setError(null);
    try {
      await apiPatch("/api/maintenance", { active: false });
      toast.success("Mode pemeliharaan dinonaktifkan.");
      await refresh();
    } catch (cause) {
      const message = errorMessage(cause);
      setError(message);
      toast.error(message);
    } finally {
      setDisabling(false);
    }
  }, [refresh, toast]);

  const signOut = useCallback(async () => {
    setLoggingOut(true);
    await logout();
  }, [logout]);

  return (
    <main
      className="flex min-h-dvh items-center justify-center bg-slate-100 px-4 py-10"
      aria-labelledby="maintenance-title"
    >
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <div
          aria-hidden
          className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-full bg-amber-100 text-2xl text-amber-800"
        >
          ⚑
        </div>
        <h1 id="maintenance-title" className="text-xl font-bold text-slate-900">
          Sistem dalam Pemeliharaan
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Sistem sedang dalam pemeliharaan, coba lagi nanti.
        </p>

        {error && (
          <div className="mt-4 text-left">
            <ErrorBanner message={error} />
          </div>
        )}

        <div className="mt-6 flex flex-col gap-2">
          <Button type="button" size="lg" onClick={() => void retry()} loading={retrying}>
            Coba lagi
          </Button>
          {canManage && (
            <Button
              type="button"
              size="lg"
              variant="danger"
              onClick={() => void disable()}
              loading={disabling}
            >
              Nonaktifkan Pemeliharaan
            </Button>
          )}
          <Button
            type="button"
            size="lg"
            variant="outline"
            onClick={() => void signOut()}
            loading={loggingOut}
          >
            Keluar
          </Button>
        </div>
      </section>
    </main>
  );
}
