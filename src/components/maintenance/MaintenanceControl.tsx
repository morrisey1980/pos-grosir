"use client";

// Kontrol mode pemeliharaan (MASTER/OWNER). Satu komponen dipakai halaman
// /maintenance (detail lengkap) dan kartu di /settings (ringkas).
// Non-MASTER hanya menerima `{ active }` dari server, jadi detail tidak pernah
// ditampilkan bila `showDetails` false.

import { useCallback, useEffect, useState } from "react";
import { apiGet, apiPatch, ApiClientError, errorMessage } from "@/lib/api/client";
import { useSession } from "@/components/auth/SessionProvider";
import { Badge, ErrorBanner, LoadingBlock } from "@/components/ui/Layout";
import { Field, Input, Textarea } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { formatDateID } from "@/components/ui/format";
import type { MaintenanceStatus } from "@/types/api";

const REASON_MAX = 300;
const DETAIL_MAX = 2000;

export interface MaintenanceControlProps {
  /** Tampilkan alasan/pelaku/detail lengkap (hanya untuk MASTER). */
  showDetails?: boolean;
}

export function MaintenanceControl({ showDetails = false }: MaintenanceControlProps) {
  const toast = useToast();
  const { refresh, maintenance: sessionMaintenance } = useSession();

  const [status, setStatus] = useState<MaintenanceStatus | null>(sessionMaintenance ?? null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet<MaintenanceStatus>("/api/maintenance");
      setStatus(data);
      setEnabled(data.active);
      setReason(data.reason ?? "");
      setDetail(data.detail ?? "");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const apply = useCallback(
    async (active: boolean) => {
      setError(null);
      setFieldError(null);

      if (active && reason.trim().length === 0) {
        setFieldError("Alasan wajib diisi saat mengaktifkan pemeliharaan.");
        return;
      }

      setSaving(true);
      try {
        const body = active
          ? {
              active: true,
              reason: reason.trim().slice(0, REASON_MAX),
              detail: detail.trim() ? detail.trim().slice(0, DETAIL_MAX) : undefined,
            }
          : { active: false };

        const data = await apiPatch<MaintenanceStatus>("/api/maintenance", body);
        setStatus(data);
        setEnabled(data.active);
        setReason(data.reason ?? "");
        setDetail(data.detail ?? "");
        toast.success(
          active
            ? "Mode pemeliharaan diaktifkan."
            : "Mode pemeliharaan dinonaktifkan."
        );
        // Segarkan /me agar gate di layout langsung mengikuti status terbaru.
        await refresh();
      } catch (cause) {
        const message = errorMessage(cause);
        const fields =
          cause instanceof ApiClientError && cause.fields.reason
            ? cause.fields.reason
            : null;
        if (fields) setFieldError(fields);
        setError(message);
        toast.error(message);
      } finally {
        setSaving(false);
      }
    },
    [detail, reason, refresh, toast]
  );

  if (loading) return <LoadingBlock label="Memuat status pemeliharaan…" />;

  return (
    <div className="space-y-4">
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-slate-700">Status saat ini:</span>
        {status?.active ? (
          <Badge tone="amber">AKTIF — sistem dikunci untuk non-MASTER</Badge>
        ) : (
          <Badge tone="green">NONAKTIF</Badge>
        )}
      </div>

      {showDetails && status?.active && (
        <dl className="grid gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-amber-800">
              Alasan
            </dt>
            <dd className="text-slate-800">{status.reason || "—"}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-amber-800">
              Mulai
            </dt>
            <dd className="text-slate-800">
              {status.startedAt ? formatDateID(status.startedAt, true) : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-amber-800">
              Dimulai oleh
            </dt>
            <dd className="font-mono text-xs text-slate-800">{status.startedBy || "—"}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs font-semibold uppercase tracking-wide text-amber-800">
              Detail teknis
            </dt>
            <dd className="whitespace-pre-wrap break-words text-slate-800">
              {status.detail || "—"}
            </dd>
          </div>
        </dl>
      )}

      <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
        <label className="flex items-start gap-2 text-sm font-semibold text-slate-800">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => {
              setEnabled(event.target.checked);
              setFieldError(null);
            }}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
          />
          <span>
            Aktifkan mode pemeliharaan
            <span className="mt-0.5 block text-xs font-normal text-slate-500">
              Pengguna selain MASTER akan melihat layar pemeliharaan dan tidak dapat memakai sistem.
            </span>
          </span>
        </label>

        {enabled && (
          <>
            <Field
              label="Alasan"
              required
              hint={`Wajib diisi, maksimal ${REASON_MAX} karakter.`}
              error={fieldError ?? undefined}
            >
              <Input
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                  setFieldError(null);
                }}
                maxLength={REASON_MAX}
                placeholder="Contoh: pemeliharaan database terjadwal"
                aria-invalid={fieldError ? true : undefined}
              />
            </Field>
            <Field label="Detail teknis (opsional)" hint={`Maksimal ${DETAIL_MAX} karakter.`}>
              <Textarea
                value={detail}
                onChange={(event) => setDetail(event.target.value)}
                maxLength={DETAIL_MAX}
                rows={4}
                placeholder="Keterangan tambahan untuk tim teknis (hanya terlihat oleh MASTER)"
              />
            </Field>
          </>
        )}

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            onClick={() => void apply(true)}
            loading={saving}
            disabled={!enabled}
          >
            {status?.active ? "Perbarui Pemeliharaan" : "Aktifkan Pemeliharaan"}
          </Button>
          {status?.active && (
            <Button
              type="button"
              variant="danger"
              onClick={() => void apply(false)}
              loading={saving}
            >
              Nonaktifkan Pemeliharaan
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
