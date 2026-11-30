"use client";

// Loop sinkronisasi outbox (ARCHITECTURE.md §5.4–§5.5).
// - baca antrean dari IndexedDB
// - flush maks. 20 item ke POST /api/sync/transactions
// - auto saat online + interval 30 detik + event perubahan antrean
// - hapus entri yang created/duplicate/recomputed, tandai failed untuk conflict/rejected

import { useCallback, useEffect, useRef, useState } from "react";
import { apiPost, errorMessage } from "@/lib/api/client";
import { createId } from "@/lib/uuid";
import type { LocalSale, OutboxEntry, SyncBatchResponse, SyncResultItem } from "@/types/api";
import {
  SYNC_EVENT,
  getDeviceId,
  idbDelete,
  idbGet,
  idbGetAll,
  idbPut,
  notifySyncChanged,
} from "./idb";
import { useOnlineStatus } from "./useOnlineStatus";

const MAX_BATCH = 20;
const INTERVAL_MS = 30_000;

interface LockLike {
  request: (name: string, callback: () => Promise<unknown>) => Promise<unknown>;
}

/** Cegah dua tab mengirim batch yang sama bersamaan bila Web Locks tersedia. */
async function withLock(run: () => Promise<void>): Promise<void> {
  const locks = (navigator as Navigator & { locks?: LockLike }).locks;
  if (locks?.request) {
    await locks.request("pos-sync-flush", run);
    return;
  }
  await run();
}

function byCreatedAt(a: OutboxEntry, b: OutboxEntry): number {
  return a.createdAt.localeCompare(b.createdAt);
}

const DONE_STATUSES: SyncResultItem["status"][] = ["created", "duplicate", "recomputed"];

export interface UseSyncQueue {
  entries: OutboxEntry[];
  pendingCount: number;
  reviewCount: number;
  loading: boolean;
  syncing: boolean;
  online: boolean;
  error: string | null;
  lastSyncAt: string | null;
  /** Kirim semua entri pending (dipanggil manual oleh tombol Sinkron). */
  flush: () => Promise<void>;
  /** Kembalikan satu entri failed/pending ke antrean aktif lalu coba kirim. */
  retry: (localId: string) => Promise<void>;
  /** Muat ulang daftar dari IndexedDB. */
  refresh: () => Promise<void>;
}

export function useSyncQueue(): UseSyncQueue {
  const online = useOnlineStatus();
  const [entries, setEntries] = useState<OutboxEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const flushingRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const rows = await idbGetAll<OutboxEntry>("outbox");
      setEntries(rows.sort(byCreatedAt));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  const flush = useCallback(async () => {
    if (flushingRef.current) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setError("Sedang offline — transaksi tetap tersimpan di perangkat");
      return;
    }

    const run = async () => {
      flushingRef.current = true;
      setSyncing(true);
      setError(null);
      try {
        const all = await idbGetAll<OutboxEntry>("outbox");
        const batch = all
          .filter((e) => e.state === "pending")
          .sort(byCreatedAt)
          .slice(0, MAX_BATCH);

        if (batch.length === 0) {
          await refresh();
          return;
        }

        const sending = batch.map((e) => ({ ...e, state: "sending" as const }));
        await Promise.all(sending.map((e) => idbPut("outbox", e)));
        setEntries((prev) =>
          prev.map((e) => sending.find((s) => s.localId === e.localId) ?? e)
        );

        const response = await apiPost<SyncBatchResponse>("/api/sync/transactions", {
          batchId: createId(),
          deviceId: getDeviceId(),
          items: sending.map((e) => ({ localId: e.localId, kind: e.kind, payload: e.payload })),
        });

        const results = new Map(response.results.map((r) => [r.localId, r]));
        for (const entry of sending) {
          const result = results.get(entry.localId);
          if (!result) {
            await idbPut("outbox", {
              ...entry,
              state: "pending",
              attempts: entry.attempts + 1,
              lastError: "Server tidak mengembalikan status untuk transaksi ini",
            } satisfies OutboxEntry);
            continue;
          }

          if (DONE_STATUSES.includes(result.status)) {
            if (result.status === "recomputed" && typeof result.serverTotal === "number") {
              const snapshot = await idbGet<LocalSale>("sales", entry.localId);
              if (snapshot) {
                await idbPut("sales", { ...snapshot, total: result.serverTotal, pending: false } satisfies LocalSale);
              }
            }
            await idbDelete("outbox", entry.localId);
            continue;
          }

          await idbPut("outbox", {
            ...entry,
            state: "failed",
            attempts: entry.attempts + 1,
            lastError: result.message ?? result.code ?? result.warning ?? "Transaksi ditolak server",
            syncedStatus: result.status,
          } satisfies OutboxEntry);
        }

        setLastSyncAt(response.serverReceivedAt ?? new Date().toISOString());
        await refresh();
        notifySyncChanged(); // beri tahu tab lain bahwa antrean berubah
      } catch (cause) {
        // Transport error / batch gagal → kembalikan semua ke pending untuk retry.
        const all = await idbGetAll<OutboxEntry>("outbox").catch(() => [] as OutboxEntry[]);
        await Promise.all(
          all
            .filter((e) => e.state === "sending")
            .map((e) =>
              idbPut("outbox", {
                ...e,
                state: "pending",
                attempts: e.attempts + 1,
                lastError: errorMessage(cause),
              } satisfies OutboxEntry)
            )
        );
        setError(errorMessage(cause));
        await refresh();
      } finally {
        flushingRef.current = false;
        setSyncing(false);
      }
    };

    await withLock(run);
  }, [refresh]);

  const retry = useCallback(
    async (localId: string) => {
      const entry = await idbGet<OutboxEntry>("outbox", localId);
      if (!entry) return;
      await idbPut("outbox", {
        ...entry,
        state: "pending",
        attempts: entry.attempts + 1,
        lastError: undefined,
        syncedStatus: undefined,
      } satisfies OutboxEntry);
      await refresh();
      if (navigator.onLine) await flush();
    },
    [flush, refresh]
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onOnline = () => {
      void refresh().then(() => flush());
    };
    const onQueueChanged = () => {
      void refresh();
    };
    window.addEventListener("online", onOnline);
    window.addEventListener(SYNC_EVENT, onQueueChanged);
    const interval = window.setInterval(() => {
      if (navigator.onLine) void flush();
    }, INTERVAL_MS);
    // Coba sekali setelah mount bila sudah online (berguna setelah reload).
    const initial = online ? window.setTimeout(() => void flush(), 1200) : null;

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener(SYNC_EVENT, onQueueChanged);
      window.clearInterval(interval);
      if (initial !== null) window.clearTimeout(initial);
    };
  }, [online, flush, refresh]);

  return {
    entries,
    pendingCount: entries.filter((e) => e.state === "pending" || e.state === "sending").length,
    reviewCount: entries.filter((e) => e.state === "failed").length,
    loading,
    syncing,
    online,
    error,
    lastSyncAt,
    flush,
    retry,
    refresh,
  };
}
