"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { apiGet, apiPost, errorMessage } from "@/lib/api/client";
import {
  Badge,
  Card,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  PageHeader,
  SummaryCards,
} from "@/components/ui/Layout";
import { DataTable, type Column } from "@/components/ui/Table";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { usePermissions } from "@/hooks/usePermissions";
import { formatDateID, formatNumber, formatRupiah } from "@/components/ui/format";

type StockItem = {
  id: string;
  sku: string;
  name: string;
  stockBase: number;
  minStock: number;
  unitCode?: string;
  costValue?: number;
};

type Movement = {
  id: string;
  productId: string;
  type: string;
  qtyBase: number;
  createdAt: string;
  note?: string;
};

type SupplierOption = { id: string; name: string };
type ProductOption = { id: string; sku: string; name: string; baseUnitCode?: string };
type Purchase = {
  id: string;
  code: string;
  supplierId: string;
  totalCost?: number;
  createdAt: string;
  status?: string;
};

type ListResponse<T> = { data: { items: T[] } };

type PurchaseRow = {
  key: string;
  productId: string;
  unitCode: string;
  qtyUnit: string;
  unitCost: string;
};

type AdjustRow = {
  key: string;
  productId: string;
  qtyBase: string;
};

type Tab = "all" | "low";

const newKey = (() => {
  let counter = 0;
  return () => `row-${++counter}`;
})();

function makePurchaseRow(): PurchaseRow {
  return { key: newKey(), productId: "", unitCode: "", qtyUnit: "1", unitCost: "0" };
}

function makeAdjustRow(): AdjustRow {
  return { key: newKey(), productId: "", qtyBase: "" };
}

export default function StockPage() {
  const toast = useToast();
  const { can, role } = usePermissions();
  const canViewCost = can("cost.view") || role === "OWNER";

  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [allItems, setAllItems] = useState<StockItem[]>([]);
  const [lowItems, setLowItems] = useState<StockItem[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [loading, setLoading] = useState(true);
  const [purchaseListLoading, setPurchaseListLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [purchaseListError, setPurchaseListError] = useState<string | null>(null);

  const [selected, setSelected] = useState<StockItem | null>(null);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [movementsLoading, setMovementsLoading] = useState(false);
  const [movementsError, setMovementsError] = useState<string | null>(null);

  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [saving, setSaving] = useState<"purchase" | "adjust" | null>(null);

  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [supplierSearch, setSupplierSearch] = useState("");
  const [productOptions, setProductOptions] = useState<ProductOption[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const [supplierId, setSupplierId] = useState("");
  const [receivedAt, setReceivedAt] = useState("");
  const [note, setNote] = useState("");
  const [purchaseRows, setPurchaseRows] = useState<PurchaseRow[]>([makePurchaseRow()]);

  const [reason, setReason] = useState("");
  const [adjustRows, setAdjustRows] = useState<AdjustRow[]>([makeAdjustRow()]);

  const requestSeq = useRef(0);

  const loadStock = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [report, low] = await Promise.all([
        apiGet<ListResponse<StockItem>>("/api/products/stock/report"),
        apiGet<ListResponse<StockItem>>("/api/products/stock/low"),
      ]);
      setAllItems(report.data.items ?? []);
      setLowItems(low.data.items ?? []);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPurchases = useCallback(async () => {
    setPurchaseListLoading(true);
    setPurchaseListError(null);
    try {
      const res = await apiGet<ListResponse<Purchase>>("/api/purchases");
      setPurchases(res.data.items ?? []);
    } catch (err) {
      setPurchaseListError(errorMessage(err));
    } finally {
      setPurchaseListLoading(false);
    }
  }, []);

  const reload = useCallback(async () => {
    await Promise.all([loadStock(), loadPurchases()]);
    if (selected) {
      const res = await apiGet<ListResponse<Movement>>(
        `/api/products/stock/movements?productId=${encodeURIComponent(selected.id)}`
      );
      setMovements(res.data.items ?? []);
    }
  }, [loadStock, loadPurchases, selected]);

  useEffect(() => {
    void loadStock();
    void loadPurchases();
  }, [loadStock, loadPurchases]);

  useEffect(() => {
    if (!purchaseOpen && !adjustOpen) return;
    let active = true;
    void (async () => {
      try {
        const [supplierRes, productRes] = await Promise.all([
          apiGet<ListResponse<SupplierOption>>(
            `/api/suppliers?search=${encodeURIComponent(supplierSearch)}`
          ),
          apiGet<ListResponse<ProductOption>>(
            `/api/products?search=${encodeURIComponent(productSearch)}`
          ),
        ]);
        if (!active) return;
        setSuppliers(supplierRes.data.items ?? []);
        setProductOptions((prev) => {
          const merged = new Map(prev.map((p) => [p.id, p]));
          for (const p of productRes.data.items ?? []) merged.set(p.id, p);
          return Array.from(merged.values());
        });
      } catch (err) {
        if (active) setFormError(errorMessage(err));
      }
    })();
    return () => {
      active = false;
    };
  }, [purchaseOpen, adjustOpen, supplierSearch, productSearch]);

  const openMovements = useCallback(async (item: StockItem) => {
    const seq = ++requestSeq.current;
    setSelected(item);
    setMovements([]);
    setMovementsError(null);
    setMovementsLoading(true);
    try {
      const res = await apiGet<ListResponse<Movement>>(
        `/api/products/stock/movements?productId=${encodeURIComponent(item.id)}`
      );
      if (seq === requestSeq.current) setMovements(res.data.items ?? []);
    } catch (err) {
      if (seq === requestSeq.current) setMovementsError(errorMessage(err));
    } finally {
      if (seq === requestSeq.current) setMovementsLoading(false);
    }
  }, []);

  const openPurchase = () => {
    setFormError(null);
    setSupplierId("");
    setSupplierSearch("");
    setReceivedAt("");
    setNote("");
    setPurchaseRows([makePurchaseRow()]);
    setPurchaseOpen(true);
  };

  const openAdjust = () => {
    setFormError(null);
    setReason("");
    setAdjustRows([makeAdjustRow()]);
    setAdjustOpen(true);
  };

  const sourceItems = tab === "low" ? lowItems : allItems;
  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sourceItems;
    return sourceItems.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        (item.unitCode ?? "").toLowerCase().includes(q)
    );
  }, [sourceItems, search]);

  const lowCount = useMemo(
    () => allItems.filter((item) => item.stockBase <= item.minStock).length,
    [allItems]
  );
  const totalValue = useMemo(
    () => allItems.reduce((sum, item) => sum + (item.stockBase || 0) * (item.costValue || 0), 0),
    [allItems]
  );

  const handleTableClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("button, a, input, select, textarea")) return;
    const row = target.closest("tbody tr");
    if (!row || !row.parentElement) return;
    const index = Array.from(row.parentElement.children).indexOf(row);
    const item = visibleItems[index];
    if (item) void openMovements(item);
  };

  const stockColumns: Column<StockItem>[] = [
    {
      key: "sku",
      label: "SKU",
      render: (row) => <span className="font-mono text-xs text-slate-600">{row.sku}</span>,
    },
    {
      key: "name",
      label: "Produk",
      render: (row) => (
        <div>
          <p className="font-medium text-slate-800">{row.name}</p>
          <p className="text-[11px] text-slate-500">{row.unitCode ?? "-"}</p>
        </div>
      ),
    },
    {
      key: "stock",
      label: "Stok",
      align: "right",
      render: (row) => (
        <span className="font-semibold text-slate-900">{formatNumber(row.stockBase)}</span>
      ),
    },
    {
      key: "min",
      label: "Min.",
      align: "right",
      render: (row) => <span className="text-slate-600">{formatNumber(row.minStock)}</span>,
    },
    {
      key: "status",
      label: "Status",
      render: (row) =>
        row.stockBase <= row.minStock ? (
          <Badge tone="amber">Menipis</Badge>
        ) : (
          <Badge tone="green">Aman</Badge>
        ),
    },
    ...(canViewCost
      ? [
          {
            key: "value",
            label: "Nilai stok",
            align: "right" as const,
            render: (row: StockItem) => (
              <span className="text-slate-700">
                {formatRupiah((row.stockBase || 0) * (row.costValue || 0))}
              </span>
            ),
          },
        ]
      : []),
    {
      key: "history",
      label: "Riwayat",
      align: "right",
      render: (row) => (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void openMovements(row)}
        >
          Lihat
        </Button>
      ),
    },
  ];

  const movementColumns: Column<Movement>[] = [
    {
      key: "createdAt",
      label: "Waktu",
      render: (row) => <span className="text-slate-600">{formatDateID(row.createdAt, true)}</span>,
    },
    {
      key: "type",
      label: "Jenis",
      render: (row) => <Badge tone={row.qtyBase >= 0 ? "green" : "red"}>{row.type}</Badge>,
    },
    {
      key: "qty",
      label: "Jumlah",
      align: "right",
      render: (row) => (
        <span className={row.qtyBase >= 0 ? "text-emerald-700" : "text-red-700"}>
          {row.qtyBase > 0 ? "+" : ""}
          {formatNumber(row.qtyBase)}
        </span>
      ),
    },
    {
      key: "note",
      label: "Catatan",
      render: (row) => <span className="text-slate-600">{row.note ?? "-"}</span>,
    },
  ];

  const purchaseColumns: Column<Purchase>[] = [
    {
      key: "code",
      label: "Kode",
      render: (row) => <span className="font-mono text-xs text-slate-700">{row.code}</span>,
    },
    {
      key: "date",
      label: "Tanggal",
      render: (row) => <span className="text-slate-600">{formatDateID(row.createdAt)}</span>,
    },
    {
      key: "supplier",
      label: "Supplier",
      render: (row) =>
        suppliers.find((s) => s.id === row.supplierId)?.name ?? row.supplierId,
    },
    {
      key: "status",
      label: "Status",
      render: (row) => <Badge tone="blue">{row.status ?? "DITERIMA"}</Badge>,
    },
    ...(canViewCost
      ? [
          {
            key: "totalCost",
            label: "Total",
            align: "right" as const,
            render: (r: Purchase) => (
              <span className="text-slate-700">{formatRupiah(r.totalCost ?? 0)}</span>
            ),
          },
        ]
      : []),
  ];

  const purchaseTotal = purchaseRows.reduce(
    (sum, row) =>
      sum + (Number(row.qtyUnit) || 0) * (canViewCost ? Number(row.unitCost) || 0 : 0),
    0
  );

  const submitPurchase = async () => {
    if (!supplierId) {
      setFormError("Pilih supplier terlebih dahulu.");
      return;
    }
    const items = purchaseRows
      .filter((row) => row.productId)
      .map((row) => ({
        productId: row.productId,
        unitCode: row.unitCode.trim() || productOptions.find((p) => p.id === row.productId)?.baseUnitCode || "",
        qtyUnit: Number(row.qtyUnit),
        unitCost: canViewCost ? Number(row.unitCost) || 0 : 0,
      }));
    if (items.length === 0) {
      setFormError("Tambahkan minimal satu produk.");
      return;
    }
    if (items.some((item) => !item.unitCode || !Number.isFinite(item.qtyUnit) || item.qtyUnit <= 0)) {
      setFormError("Setiap baris harus memiliki unit dan jumlah lebih dari nol.");
      return;
    }
    setFormError(null);
    setSaving("purchase");
    try {
      await apiPost("/api/purchases", {
        supplierId,
        ...(receivedAt ? { receivedAt } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        items,
      });
      toast.success("Stok masuk berhasil dicatat.");
      setPurchaseOpen(false);
      await reload();
    } catch (err) {
      setFormError(errorMessage(err));
      toast.error(errorMessage(err));
    } finally {
      setSaving(null);
    }
  };

  const submitAdjust = async () => {
    const adjustments = adjustRows
      .filter((row) => row.productId)
      .map((row) => ({ productId: row.productId, qtyBase: Number(row.qtyBase) }));
    if (!reason.trim()) {
      setFormError("Alasan penyesuaian wajib diisi.");
      return;
    }
    if (adjustments.length === 0) {
      setFormError("Tambahkan minimal satu produk.");
      return;
    }
    if (adjustments.some((a) => !Number.isFinite(a.qtyBase) || a.qtyBase === 0)) {
      setFormError("Jumlah penyesuaian harus berupa angka bukan nol (boleh negatif).");
      return;
    }
    setFormError(null);
    setSaving("adjust");
    try {
      await apiPost("/api/products/stock/adjust", {
        reason: reason.trim(),
        adjustments,
      });
      toast.success("Penyesuaian stok berhasil disimpan.");
      setAdjustOpen(false);
      await reload();
    } catch (err) {
      setFormError(errorMessage(err));
      toast.error(errorMessage(err));
    } finally {
      setSaving(null);
    }
  };

  const summaryItems = [
    { label: "Total produk", value: formatNumber(allItems.length) },
    { label: "Stok menipis", value: formatNumber(lowCount), tone: lowCount > 0 ? "text-amber-700" : "" },
    ...(canViewCost ? [{ label: "Nilai stok", value: formatRupiah(totalValue) }] : []),
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <PageHeader
        title="Stok"
        subtitle="Pantau stok, catat pembelian, dan lakukan penyesuaian."
        actions={
          <>
            {can("stock.adjust") && (
              <Button type="button" variant="outline" onClick={openAdjust}>
                Opname / Adjust
              </Button>
            )}
            {can("stock.in") && (
              <Button type="button" variant="primary" onClick={openPurchase}>
                Stok masuk (Pembelian)
              </Button>
            )}
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void loadStock()} />}
      {loading ? (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3">
            <LoadingBlock label="Memuat ringkasan…" />
          </div>
          <Card>
            <LoadingBlock label="Memuat stok…" />
          </Card>
        </>
      ) : (
        <>
          <SummaryCards items={summaryItems} />

          <Card
            title="Daftar stok"
            action={
              <div className="relative w-full sm:w-64">
                <Input
                  aria-label="Cari produk"
                  label="Cari produk"
                  type="search"
                  placeholder="Nama, SKU, atau unit"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            }
          >
            <div className="mb-4 flex gap-2" role="tablist" aria-label="Filter stok">
              <Button
                type="button"
                role="tab"
                aria-selected={tab === "all"}
                size="sm"
                variant={tab === "all" ? "primary" : "secondary"}
                onClick={() => setTab("all")}
              >
                Semua ({allItems.length})
              </Button>
              <Button
                type="button"
                role="tab"
                aria-selected={tab === "low"}
                size="sm"
                variant={tab === "low" ? "primary" : "secondary"}
                onClick={() => setTab("low")}
              >
                Menipis ({lowItems.length})
              </Button>
            </div>
            {visibleItems.length === 0 ? (
              <EmptyState
                title={tab === "low" ? "Tidak ada stok menipis" : "Tidak ada produk"}
                description={
                  search
                    ? "Coba kata kunci lain."
                    : "Stok akan muncul setelah produk dan pembelian dicatat."
                }
              />
            ) : (
              <div onClick={handleTableClick}>
                <DataTable
                  columns={stockColumns}
                  rows={visibleItems}
                  compact
                  rowKey={(row) => row.id}
                  emptyTitle="Tidak ada produk"
                />
              </div>
            )}
            <p className="mt-2 text-[11px] text-slate-500">
              Klik baris untuk melihat riwayat mutasi produk.
            </p>
          </Card>

          {selected && (
            <Card
              className="mt-5"
              title={`Riwayat mutasi — ${selected.name}`}
              action={
                <Button type="button" size="sm" variant="ghost" onClick={() => setSelected(null)}>
                  Tutup panel
                </Button>
              }
            >
              {movementsError ? (
                <ErrorBanner message={movementsError} onRetry={() => void openMovements(selected)} />
              ) : movementsLoading ? (
                <LoadingBlock label="Memuat riwayat…" />
              ) : movements.length === 0 ? (
                <EmptyState title="Belum ada mutasi" description="Mutasi stok akan tampil di sini." />
              ) : (
                <DataTable
                  columns={movementColumns}
                  rows={movements}
                  compact
                  rowKey={(row) => row.id}
                />
              )}
            </Card>
          )}

          <Card className="mt-5" title="Pembelian terakhir">
            {purchaseListError ? (
              <ErrorBanner message={purchaseListError} onRetry={() => void loadPurchases()} />
            ) : purchaseListLoading ? (
              <LoadingBlock label="Memuat pembelian…" />
            ) : (
              <DataTable
                columns={purchaseColumns}
                rows={purchases.slice(0, 10)}
                compact
                rowKey={(row) => row.id}
                emptyTitle="Belum ada pembelian"
              />
            )}
          </Card>
        </>
      )}

      <Modal
        open={purchaseOpen}
        onClose={() => setPurchaseOpen(false)}
        title="Stok masuk (Pembelian)"
        width="max-w-3xl"
      >
        <div className="space-y-4">
          {formError && <ErrorBanner message={formError} />}
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Supplier"
              required
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
            >
              <option value="">— Pilih supplier —</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            <Input
              label="Cari supplier"
              type="search"
              placeholder="Nama supplier"
              value={supplierSearch}
              onChange={(e) => setSupplierSearch(e.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Tanggal diterima"
              type="date"
              value={receivedAt}
              onChange={(e) => setReceivedAt(e.target.value)}
            />
            <Input
              label="Cari produk"
              type="search"
              placeholder="Nama atau SKU produk"
              value={productSearch}
              onChange={(e) => setProductSearch(e.target.value)}
            />
          </div>
          <Textarea
            label="Catatan"
            rows={2}
            placeholder="Opsional"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />

          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-700">Barang diterima</p>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setPurchaseRows((rows) => [...rows, makePurchaseRow()])}
              >
                + Tambah baris
              </Button>
            </div>
            <div className="space-y-3">
              {purchaseRows.map((row, index) => (
                <div key={row.key} className="rounded-lg border border-slate-200 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-600">Baris {index + 1}</span>
                    {purchaseRows.length > 1 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setPurchaseRows((rows) => rows.filter((r) => r.key !== row.key))
                        }
                      >
                        Hapus
                      </Button>
                    )}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    <Select
                      label="Produk"
                      value={row.productId}
                      onChange={(e) => {
                        const product = productOptions.find((p) => p.id === e.target.value);
                        setPurchaseRows((rows) =>
                          rows.map((r) =>
                            r.key === row.key
                              ? {
                                  ...r,
                                  productId: e.target.value,
                                  unitCode: product?.baseUnitCode ?? r.unitCode,
                                }
                              : r
                          )
                        );
                      }}
                    >
                      <option value="">— Pilih produk —</option>
                      {productOptions.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.sku} — {p.name}
                        </option>
                      ))}
                      {row.productId && !productOptions.some((p) => p.id === row.productId) && (
                        <option value={row.productId}>{row.productId}</option>
                      )}
                    </Select>
                    <Input
                      label="Unit"
                      placeholder="pcs"
                      value={row.unitCode}
                      onChange={(e) =>
                        setPurchaseRows((rows) =>
                          rows.map((r) => (r.key === row.key ? { ...r, unitCode: e.target.value } : r))
                        )
                      }
                    />
                    <Input
                      label="Qty"
                      type="number"
                      min="0"
                      step="any"
                      value={row.qtyUnit}
                      onChange={(e) =>
                        setPurchaseRows((rows) =>
                          rows.map((r) => (r.key === row.key ? { ...r, qtyUnit: e.target.value } : r))
                        )
                      }
                    />
                    {canViewCost && (
                      <Input
                        label="Biaya satuan"
                        type="number"
                        min="0"
                        step="any"
                        value={row.unitCost}
                        onChange={(e) =>
                          setPurchaseRows((rows) =>
                            rows.map((r) =>
                              r.key === row.key ? { ...r, unitCost: e.target.value } : r
                            )
                          )
                        }
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {canViewCost && (
            <div className="flex justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
              <span className="font-semibold text-slate-700">Total pembelian</span>
              <span className="font-bold text-slate-900">{formatRupiah(purchaseTotal)}</span>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
            <Button type="button" variant="secondary" onClick={() => setPurchaseOpen(false)}>
              Batal
            </Button>
            <Button type="button" variant="primary" disabled={saving === "purchase"} onClick={() => void submitPurchase()}>
              {saving === "purchase" ? "Menyimpan…" : "Simpan stok masuk"}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={adjustOpen} onClose={() => setAdjustOpen(false)} title="Opname / Adjust stok" width="max-w-2xl">
        <div className="space-y-4">
          {formError && <ErrorBanner message={formError} />}
          <Textarea
            label="Alasan penyesuaian"
            required
            rows={2}
            placeholder="Contoh: hasil opname gudang"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-700">Penyesuaian produk</p>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setAdjustRows((rows) => [...rows, makeAdjustRow()])}
              >
                + Tambah baris
              </Button>
            </div>
            <div className="space-y-3">
              {adjustRows.map((row, index) => (
                <div key={row.key} className="rounded-lg border border-slate-200 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-600">Baris {index + 1}</span>
                    {adjustRows.length > 1 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setAdjustRows((rows) => rows.filter((r) => r.key !== row.key))}
                      >
                        Hapus
                      </Button>
                    )}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Select
                      label="Produk"
                      value={row.productId}
                      onChange={(e) =>
                        setAdjustRows((rows) =>
                          rows.map((r) => (r.key === row.key ? { ...r, productId: e.target.value } : r))
                        )
                      }
                    >
                      <option value="">— Pilih produk —</option>
                      {productOptions.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.sku} — {p.name}
                        </option>
                      ))}
                      {row.productId && !productOptions.some((p) => p.id === row.productId) && (
                        <option value={row.productId}>{row.productId}</option>
                      )}
                    </Select>
                    <Input
                      label="Delta stok (+ / -)"
                      type="number"
                      step="any"
                      placeholder="Contoh: -3"
                      value={row.qtyBase}
                      onChange={(e) =>
                        setAdjustRows((rows) =>
                          rows.map((r) => (r.key === row.key ? { ...r, qtyBase: e.target.value } : r))
                        )
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
            <Button type="button" variant="secondary" onClick={() => setAdjustOpen(false)}>
              Batal
            </Button>
            <Button type="button" variant="primary" disabled={saving === "adjust"} onClick={() => void submitAdjust()}>
              {saving === "adjust" ? "Menyimpan…" : "Simpan penyesuaian"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
