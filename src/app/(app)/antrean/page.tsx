"use client";

// Antrean sinkron (§5.5): lihat status tiap entri outbox, kirim manual,
// coba lagi entri gagal, dan hapus entri yang sudah berhasil diproses server.

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Badge, EmptyState, ErrorBanner, LoadingBlock, PageHeader, SummaryCards } from "@/components/ui/Layout";
import { formatDateID, formatRupiah } from "@/components/ui/format";
import { useToast } from "@/components/ui/Toast";
import { errorMessage } from "@/lib/api/client";
import { idbDelete } from "@/hooks/idb";
import { useSyncQueue } from "@/hooks/useSyncQueue";
import type { OutboxEntry, SyncItemStatus } from "@/types/api";

const DONE_STATUSES: SyncItemStatus[] = ["created", "duplicate", "recomputed"];

function isDone(entry: OutboxEntry): boolean {
  return entry.state === "acked" || (entry.syncedStatus !== undefined && DONE_STATUSES.includes(entry.syncedStatus));
}

function statusOf(entry: OutboxEntry): { label: string; tone: "green" | "amber" | "red" | "blue" | "slate" } {
  if (isDone(entry)) return { label: "Berhasil", tone: "green" };
  if (entry.state === "sending") return { label: "Mengirim…", tone: "blue" };
  if (entry.state === "failed") {
    return { label: `Perlu review${entry.syncedStatus ? ` · ${entry.syncedStatus}` : ""}`, tone: "red" };
  }
  return { label: "Menunggu", tone: "amber" };
}

export default function AntreanPage() {
  const {
    entries,
    loading,
    syncing,
    online,
    error,
    lastSyncAt,
    pendingCount,
    reviewCount,
    flush,
    retry,
    refresh,
  } = useSyncQueue();
  const toast = useToast();
  const [deleting, setDeleting] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const doneCount = entries.filter(isDone).length;

  async function onSync(): Promise<void> {
    setActionError(null);
    await flush();
    toast.info("Sinkronisasi selesai. Periksa status tiap transaksi di bawah.");
  }

  async function onRetry(entry: OutboxEntry): Promise<void> {
    setActionError(null);
    try {
      await retry(entry.localId);
      toast.info("Transaksi dikembalikan ke antrean aktif.");
    } catch (cause) {
      setActionError(errorMessage(cause));
    }
  }

  async function onDelete(entry: OutboxEntry): Promise<void> {
    if (!isDone(entry)) return;
    setDeleting(entry.localId);
    setActionError(null);
    try {
      await idbDelete("outbox", entry.localId);
      await refresh();
      toast.success("Entri berhasil dihapus dari antrean.");
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setDeleting(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Antrean Sync"
        subtitle="Transaksi offline tersimpan di perangkat sampai berhasil dikirim ke server"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={online ? "green" : "red"}>{online ? "Online" : "Offline"}</Badge>
            <Link
              href="/kasir"
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            >
              Ke Kasir
            </Link>
            <Button
              onClick={() => void onSync()}
              loading={syncing}
              disabled={!online || syncing || pendingCount === 0}
            >
              Sinkron sekarang{pendingCount > 0 ? ` (${pendingCount})` : ""}
            </Button>
          </div>
        }
      />

      {!online && (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" role="status">
          Sedang offline — sinkronisasi otomatis dilanjutkan saat koneksi kembali.
        </p>
      )}

      <SummaryCards
        items={[
          { label: "Menunggu", value: String(pendingCount), tone: "text-amber-700" },
          { label: "Perlu review", value: String(reviewCount), tone: "text-red-700" },
          { label: "Berhasil", value: String(doneCount), tone: "text-emerald-700" },
          {
            label: "Sinkron terakhir",
            value: lastSyncAt ? formatDateID(lastSyncAt, true) : "—",
          },
        ]}
      />

      {(error || actionError) && (
        <ErrorBanner message={actionError ?? error ?? ""} onRetry={() => void onSync()} />
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white">
          <LoadingBlock label="Memuat antrean…" />
        </div>
      ) : entries.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white">
          <EmptyState
            title="Tidak ada transaksi dalam antrean"
            description="Semua transaksi sudah tersinkron, atau belum ada transaksi offline yang dibuat."
          />
        </div>
      ) : (
        <ul className="space-y-3">
          {entries.map((entry) => {
            const status = statusOf(entry);
            const payload = entry.payload as { id?: string; code?: string; total?: number };
            return (
              <li key={entry.localId} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-bold text-slate-900">{entry.code || "Tanpa kode"}</p>
                      <Badge tone={status.tone}>{status.label}</Badge>
                      <Badge tone="slate">{entry.kind === "sale" ? "Penjualan" : "Pembayaran"}</Badge>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {formatDateID(entry.createdAt, true)} · {entry.attempts} percobaan · ID{" "}
                      <span className="font-mono">{entry.localId}</span>
                    </p>
                  </div>
                  <p className="text-sm font-bold tabular-nums text-teal-800">
                    {formatRupiah(entry.total ?? payload.total ?? 0)}
                  </p>
                </div>

                {entry.lastError && (
                  <p className="mt-2 rounded-lg border border-red-100 bg-red-50 px-2.5 py-1.5 text-xs text-red-800" role="alert">
                    {entry.lastError}
                  </p>
                )}
                {payload.id && payload.id !== entry.localId && (
                  <p className="mt-1 text-[11px] text-slate-400">Ref: {payload.id}</p>
                )}

                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  {(entry.state === "failed" || entry.state === "pending") && (
                    <Button size="sm" variant="outline" onClick={() => void onRetry(entry)}>
                      Coba lagi
                    </Button>
                  )}
                  {isDone(entry) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={deleting === entry.localId}
                      onClick={() => void onDelete(entry)}
                      aria-label={`Hapus entri ${entry.code} dari antrean`}
                    >
                      Hapus
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
