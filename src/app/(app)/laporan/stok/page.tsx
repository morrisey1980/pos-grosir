"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiGet, errorMessage } from "@/lib/api/client";
import {
  Badge,
  Card,
  ErrorBanner,
  LoadingBlock,
  PageHeader,
  SummaryCards,
} from "@/components/ui/Layout";
import { DataTable, type Column } from "@/components/ui/Table";
import { Button } from "@/components/ui/Button";
import { usePermissions } from "@/hooks/usePermissions";
import { formatDateID, formatNumber, formatRupiah } from "@/components/ui/format";

interface StockItem {
  productId?: string;
  sku?: string;
  name?: string;
  stockBase?: number;
  minStock?: number;
  unit?: string;
  belowMin?: boolean;
  stockValue?: number;
}

interface StockReportDto {
  items?: StockItem[];
  generatedAt?: string;
  costValue?: number;
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export default function LaporanStokPage() {
  const { can, role } = usePermissions();
  const [data, setData] = useState<StockReportDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const showCost = can("cost.view") || role === "OWNER";

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await apiGet<StockReportDto>("/api/reports/stock");
      setData(result ?? {});
    } catch (cause) {
      setData(null);
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const items = useMemo<StockItem[]>(() => {
    return Array.isArray(data?.items) ? data.items : [];
  }, [data]);

  const columns = useMemo<Column<StockItem>[]>(() => {
    const base: Column<StockItem>[] = [
      {
        key: "name",
        label: "Produk",
        render: (row) => (
          <div>
            <p className="font-medium text-slate-800">{row.name || "—"}</p>
            {row.sku && <p className="text-[11px] text-slate-500">{row.sku}</p>}
          </div>
        ),
      },
      {
        key: "stockBase",
        label: "Stok akhir",
        align: "right",
        render: (row) => (
          <span className="font-semibold tabular-nums">
            {formatNumber(row.stockBase)} {row.unit}
          </span>
        ),
      },
      {
        key: "minStock",
        label: "Min. stok",
        align: "right",
        render: (row) => formatNumber(row.minStock),
      },
      {
        key: "status",
        label: "Status",
        align: "center",
        render: (row) =>
          row.belowMin ? <Badge tone="amber">Di bawah minimum</Badge> : <Badge tone="green">Aman</Badge>,
      },
    ];
    if (showCost) {
      base.push({
        key: "stockValue",
        label: "Nilai stok",
        align: "right",
        render: (row) => formatRupiah(row.stockValue),
      });
    }
    return base;
  }, [showCost]);

  const totalStock = items.reduce((sum, item) => sum + num(item.stockBase), 0);
  const belowMin = items.filter((item) => item.belowMin).length;

  return (
    <>
      <PageHeader
        title="Laporan Stok"
        subtitle="Posisi stok akhir seluruh produk aktif."
        actions={
          <Button variant="outline" onClick={() => void load()} disabled={loading}>
            Muat ulang
          </Button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {data && (
        <SummaryCards
          items={[
            { label: "Jenis produk", value: formatNumber(items.length) },
            { label: "Total stok", value: formatNumber(totalStock) },
            { label: "Stok menipis", value: formatNumber(belowMin) },
            ...(showCost ? [{ label: "Nilai stok", value: formatRupiah(data.costValue) }] : []),
          ]}
        />
      )}

      <Card
        title="Rincian stok"
        action={
          data?.generatedAt ? (
            <span className="text-xs text-slate-500">
              Diperbarui {formatDateID(data.generatedAt, true)}
            </span>
          ) : undefined
        }
      >
        {loading ? (
          <LoadingBlock label="Memuat laporan stok…" />
        ) : (
          <DataTable
            columns={columns}
            rows={items}
            rowKey={(row, index) => String(row.productId ?? row.sku ?? index)}
            emptyTitle={error ? "Laporan tidak tersedia" : "Belum ada produk aktif"}
            compact
          />
        )}
      </Card>
    </>
  );
}
