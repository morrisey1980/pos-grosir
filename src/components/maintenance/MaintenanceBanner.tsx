"use client";

// Banner khusus MASTER saat mode pemeliharaan aktif. MASTER tetap dapat
// memakai sistem dan melihat alasan/detail teknis lengkap.

import Link from "next/link";
import { useCallback, useState } from "react";
import { apiPatch, errorMessage } from "@/lib/api/client";
import { useSession } from "@/components/auth/SessionProvider";
import { Badge } from "@/components/ui/Layout";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { formatDateID } from "@/components/ui/format";
import type { MaintenanceStatus } from "@/types/api";

export interface MaintenanceBannerProps {
  status: MaintenanceStatus;
}

export function MaintenanceBanner({ status }: MaintenanceBannerProps) {
  const { refresh } = useSession();
  const toast = useToast();
  const [disabling, setDisabling] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <section
      aria-label="Status pemeliharaan aktif"
      className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="amber">MODE PEMELIHARAAN AKTIF</Badge>
          <p className="text-sm font-semibold">
            Non-MASTER dikunci. Anda tetap dapat mengakses sistem sebagai MASTER.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/maintenance"
            className="inline-flex min-h-9 items-center rounded-lg border border-amber-400 bg-white px-3 text-xs font-bold text-amber-900 hover:bg-amber-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
          >
            Kelola pemeliharaan
          </Link>
          <Button
            type="button"
            size="sm"
            variant="danger"
            onClick={() => void disable()}
            loading={disabling}
          >
            Nonaktifkan
          </Button>
        </div>
      </div>

      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-[11px] font-bold uppercase tracking-wide text-amber-800">Alasan</dt>
          <dd className="text-slate-900">{status.reason || "—"}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-bold uppercase tracking-wide text-amber-800">
            Waktu mulai
          </dt>
          <dd className="text-slate-900">
            {status.startedAt ? formatDateID(status.startedAt, true) : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-bold uppercase tracking-wide text-amber-800">Pelaku</dt>
          <dd className="font-mono text-xs text-slate-900">{status.startedBy || "—"}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-[11px] font-bold uppercase tracking-wide text-amber-800">
            Detail teknis
          </dt>
          <dd className="whitespace-pre-wrap break-words text-slate-900">
            {status.detail || "—"}
          </dd>
        </div>
      </dl>

      {error && (
        <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
