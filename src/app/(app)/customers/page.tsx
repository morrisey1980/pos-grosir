"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiGet, apiPatch, apiPost, apiPut, errorMessage, query } from "@/lib/api/client";
import {
  PageHeader,
  Card,
  LoadingBlock,
  EmptyState,
  ErrorBanner,
  Badge,
} from "@/components/ui/Layout";
import { DataTable, type Column } from "@/components/ui/Table";
import { Field, Input, Select, Textarea } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { usePermissions } from "@/hooks/usePermissions";
import { formatNumber, formatRupiah } from "@/components/ui/format";

interface CustomerDto {
  id: string;
  code: string;
  name: string;
  phone: string;
  address?: string | null;
  note?: string | null;
  limitPiutang?: number | string | null;
  limitTempo?: number | string | null;
  isActive?: boolean | number | null;
  receivableTotal?: number | string | null;
}

interface ProductOption {
  id: string;
  sku?: string;
  name: string;
  baseUnitCode?: string;
}

interface PriceDto {
  id?: string;
  productId: string;
  unitCode: string;
  minQty: number | string;
  priceAmount: number | string;
  note?: string | null;
}

interface CustomerForm {
  code: string;
  name: string;
  phone: string;
  address: string;
  note: string;
  limitPiutang: string;
  limitTempo: string;
  isActive: string;
}

interface PriceRow {
  key: string;
  productId: string;
  productLabel: string;
  unitCode: string;
  minQty: string;
  priceAmount: string;
  note: string;
}

const EMPTY_FORM: CustomerForm = {
  code: "",
  name: "",
  phone: "",
  address: "",
  note: "",
  limitPiutang: "0",
  limitTempo: "0",
  isActive: "1",
};

function toNumber(value: number | string | null | undefined): number {
  const result = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(result) ? result : 0;
}

function newRow(): PriceRow {
  return {
    key: `row-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    productId: "",
    productLabel: "",
    unitCode: "",
    minQty: "1",
    priceAmount: "",
    note: "",
  };
}

export default function CustomersPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const canEdit = can("customer.edit");
  const canSetPrice = can("price.edit");

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [customers, setCustomers] = useState<CustomerDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerDto | null>(null);
  const [form, setForm] = useState<CustomerForm>(EMPTY_FORM);
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [priceOpen, setPriceOpen] = useState(false);
  const [priceCustomer, setPriceCustomer] = useState<CustomerDto | null>(null);
  const [rows, setRows] = useState<PriceRow[]>([]);
  const [priceReason, setPriceReason] = useState("");
  const [priceLoading, setPriceLoading] = useState(false);
  const [priceSaving, setPriceSaving] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);

  const [activeRowKey, setActiveRowKey] = useState<string | null>(null);
  const [productSearch, setProductSearch] = useState("");
  const [productOptions, setProductOptions] = useState<ProductOption[]>([]);
  const [productLoading, setProductLoading] = useState(false);
  const [productError, setProductError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await apiGet<{ items?: CustomerDto[] }>(`/api/customers${query({ search })}`);
      setCustomers(Array.isArray(result.items) ? result.items : []);
    } catch (cause) {
      setError(errorMessage(cause));
      setCustomers([]);
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void loadCustomers();
  }, [loadCustomers]);

  // Cari produk untuk baris harga khusus yang sedang aktif (debounce).
  useEffect(() => {
    if (!priceOpen || !activeRowKey) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setProductLoading(true);
      setProductError(null);
      try {
        const result = await apiGet<{ items?: ProductOption[] }>(
          `/api/products${query({ search: productSearch.trim() })}`
        );
        if (!cancelled) setProductOptions(Array.isArray(result.items) ? result.items : []);
      } catch (cause) {
        if (!cancelled) {
          setProductOptions([]);
          setProductError(errorMessage(cause));
        }
      } finally {
        if (!cancelled) setProductLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [priceOpen, activeRowKey, productSearch]);

  const setFormValue = (key: keyof CustomerForm, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (customer: CustomerDto) => {
    setEditing(customer);
    setForm({
      code: customer.code ?? "",
      name: customer.name ?? "",
      phone: customer.phone ?? "",
      address: customer.address ?? "",
      note: customer.note ?? "",
      limitPiutang: String(toNumber(customer.limitPiutang)),
      limitTempo: String(toNumber(customer.limitTempo)),
      isActive: customer.isActive === false || customer.isActive === 0 ? "0" : "1",
    });
    setFormError(null);
    setFormOpen(true);
  };

  const saveCustomer = async () => {
    if (!form.code.trim() || !form.name.trim() || !form.phone.trim()) {
      setFormError("Kode, nama, dan telepon wajib diisi.");
      return;
    }
    const limitPiutang = toNumber(form.limitPiutang);
    const limitTempo = toNumber(form.limitTempo);
    if (limitPiutang < 0 || limitTempo < 0) {
      setFormError("Limit piutang dan limit tempo tidak boleh negatif.");
      return;
    }
    const common = {
      name: form.name.trim(),
      phone: form.phone.trim(),
      address: form.address.trim(),
      note: form.note.trim(),
      limitPiutang,
      limitTempo,
      isActive: form.isActive === "1",
    };
    setFormSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await apiPatch(`/api/customers/${encodeURIComponent(editing.id)}`, common);
        toast.success("Pelanggan berhasil diperbarui.");
      } else {
        await apiPost("/api/customers", { code: form.code.trim(), ...common });
        toast.success("Pelanggan berhasil ditambahkan.");
      }
      setFormOpen(false);
      await loadCustomers();
    } catch (cause) {
      setFormError(errorMessage(cause));
      toast.error(errorMessage(cause));
    } finally {
      setFormSaving(false);
    }
  };

  const openPrices = async (customer: CustomerDto) => {
    setPriceCustomer(customer);
    setPriceOpen(true);
    setPriceLoading(true);
    setPriceError(null);
    setPriceReason("");
    setRows([]);
    setActiveRowKey(null);
    setProductSearch("");
    setProductOptions([]);
    try {
      const result = await apiGet<{ prices?: PriceDto[] }>(
        `/api/customers/${encodeURIComponent(customer.id)}/prices`
      );
      setRows(
        (Array.isArray(result.prices) ? result.prices : []).map((price) => ({
          key: newRow().key,
          productId: price.productId ?? "",
          productLabel: price.productId ? `Produk ${price.productId.slice(0, 8)}` : "",
          unitCode: price.unitCode ?? "",
          minQty: String(toNumber(price.minQty)),
          priceAmount: String(toNumber(price.priceAmount)),
          note: price.note ?? "",
        }))
      );
    } catch (cause) {
      setPriceError(errorMessage(cause));
    } finally {
      setPriceLoading(false);
    }
  };

  const updateRow = (key: string, patch: Partial<PriceRow>) => {
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const selectProduct = (key: string, product: ProductOption) => {
    updateRow(key, {
      productId: product.id,
      productLabel: `${product.sku ? `${product.sku} — ` : ""}${product.name}`,
      unitCode: product.baseUnitCode ?? "",
    });
    setActiveRowKey(null);
    setProductSearch("");
    setProductOptions([]);
  };

  const savePrices = async () => {
    if (!priceCustomer) return;
    if (rows.length === 0) {
      setPriceError("Tambahkan minimal satu baris harga khusus.");
      return;
    }
    const prices = rows.map((row) => ({
      productId: row.productId,
      unitCode: row.unitCode.trim(),
      minQty: toNumber(row.minQty),
      priceAmount: toNumber(row.priceAmount),
      note: row.note.trim() || undefined,
    }));
    if (
      prices.some(
        (item) =>
          !item.productId ||
          !item.unitCode ||
          !Number.isFinite(item.minQty) ||
          item.minQty < 1 ||
          !Number.isFinite(item.priceAmount) ||
          item.priceAmount <= 0
      )
    ) {
      setPriceError("Setiap baris harus memiliki produk, unit, min qty ≥ 1, dan harga > 0.");
      return;
    }
    setPriceSaving(true);
    setPriceError(null);
    try {
      await apiPut(`/api/customers/${encodeURIComponent(priceCustomer.id)}/prices`, {
        prices,
        reason: priceReason.trim() || undefined,
      });
      toast.success("Harga khusus berhasil disimpan.");
      setPriceOpen(false);
      await loadCustomers();
    } catch (cause) {
      setPriceError(errorMessage(cause));
      toast.error(errorMessage(cause));
    } finally {
      setPriceSaving(false);
    }
  };

  const columns = useMemo<Column<CustomerDto>[]>(() => {
    const list: Column<CustomerDto>[] = [
      { key: "code", label: "Kode", render: (row) => <span className="font-medium text-slate-800">{row.code}</span> },
      { key: "name", label: "Nama", render: (row) => row.name },
      { key: "phone", label: "Telepon", render: (row) => row.phone },
      {
        key: "limitPiutang",
        label: "Limit Piutang",
        align: "right",
        render: (row) => <span className="tabular-nums">{formatRupiah(toNumber(row.limitPiutang))}</span>,
      },
      {
        key: "limitTempo",
        label: "Limit Tempo",
        align: "right",
        render: (row) => `${formatNumber(toNumber(row.limitTempo))} hari`,
      },
      {
        key: "receivable",
        label: "Total Piutang",
        align: "right",
        render: (row) => {
          const total = toNumber(row.receivableTotal);
          const limit = toNumber(row.limitPiutang);
          const over = limit > 0 && total > limit;
          return over ? (
            <Badge tone="red">{formatRupiah(total)}</Badge>
          ) : (
            <span className="tabular-nums">{formatRupiah(total)}</span>
          );
        },
      },
      {
        key: "status",
        label: "Status",
        render: (row) =>
          row.isActive === false || row.isActive === 0 ? (
            <Badge tone="slate">Nonaktif</Badge>
          ) : (
            <Badge tone="green">Aktif</Badge>
          ),
      },
    ];
    if (canEdit || canSetPrice) {
      list.push({
        key: "actions",
        label: "Aksi",
        align: "right",
        render: (row) => (
          <div className="flex flex-wrap justify-end gap-1.5">
            {canEdit && (
              <Button size="sm" variant="outline" onClick={() => openEdit(row)}>
                Edit
              </Button>
            )}
            {canSetPrice && (
              <Button size="sm" variant="secondary" onClick={() => void openPrices(row)}>
                Harga Khusus
              </Button>
            )}
          </div>
        ),
      });
    }
    return list;
  }, [canEdit, canSetPrice, loadCustomers]);

  return (
    <>
      <PageHeader
        title="Pelanggan"
        subtitle="Kelola data pelanggan, limit kredit, dan harga khusus."
        actions={
          canEdit ? (
            <Button onClick={openCreate} icon={<span aria-hidden>+</span>}>
              Tambah Pelanggan
            </Button>
          ) : undefined
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void loadCustomers()} />}

      <Card
        title="Daftar Pelanggan"
        action={
          <div className="w-full sm:w-64">
            <Input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Cari kode, nama, atau telepon…"
              aria-label="Cari pelanggan"
            />
          </div>
        }
      >
        <DataTable
          columns={columns}
          rows={customers}
          loading={loading}
          rowKey={(row) => row.id}
          emptyTitle="Belum ada pelanggan"
        />
      </Card>

      {/* Modal tambah / edit pelanggan */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? "Edit Pelanggan" : "Tambah Pelanggan"}
      >
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void saveCustomer();
          }}
        >
          {formError && <ErrorBanner message={formError} />}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Kode" required>
              <Input
                value={form.code}
                onChange={(event) => setFormValue("code", event.target.value)}
                disabled={Boolean(editing)}
                required
                autoComplete="off"
              />
            </Field>
            <Field label="Nama" required>
              <Input
                value={form.name}
                onChange={(event) => setFormValue("name", event.target.value)}
                required
              />
            </Field>
            <Field label="Telepon" required>
              <Input
                type="tel"
                value={form.phone}
                onChange={(event) => setFormValue("phone", event.target.value)}
                required
              />
            </Field>
            <Field label="Status">
              <Select value={form.isActive} onChange={(event) => setFormValue("isActive", event.target.value)}>
                <option value="1">Aktif</option>
                <option value="0">Nonaktif</option>
              </Select>
            </Field>
            <Field label="Limit Piutang" hint="0 berarti tanpa batas piutang.">
              <Input
                type="number"
                min="0"
                step="1"
                value={form.limitPiutang}
                onChange={(event) => setFormValue("limitPiutang", event.target.value)}
              />
            </Field>
            <Field label="Limit Tempo (hari)">
              <Input
                type="number"
                min="0"
                step="1"
                value={form.limitTempo}
                onChange={(event) => setFormValue("limitTempo", event.target.value)}
              />
            </Field>
          </div>
          <Field label="Alamat">
            <Textarea
              rows={2}
              value={form.address}
              onChange={(event) => setFormValue("address", event.target.value)}
            />
          </Field>
          <Field label="Catatan">
            <Textarea
              rows={2}
              value={form.note}
              onChange={(event) => setFormValue("note", event.target.value)}
            />
          </Field>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
              Batal
            </Button>
            <Button type="submit" loading={formSaving}>
              Simpan
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal harga khusus */}
      <Modal
        open={priceOpen}
        onClose={() => setPriceOpen(false)}
        title={`Harga Khusus — ${priceCustomer?.name ?? ""}`}
        width="max-w-4xl"
      >
        {priceLoading ? (
          <LoadingBlock label="Memuat harga khusus…" />
        ) : (
          <div className="space-y-3">
            {priceError && <ErrorBanner message={priceError} />}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-600">
                Pilih produk, tentukan unit, minimum quantity, dan harga khusus per baris.
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setRows((prev) => [...prev, newRow()])}
              >
                + Tambah Baris
              </Button>
            </div>

            {rows.length === 0 ? (
              <EmptyState title="Belum ada harga khusus" description="Klik Tambah Baris untuk mulai." />
            ) : (
              <div className="space-y-3">
                {rows.map((row, index) => (
                  <div
                    key={row.key}
                    className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3 sm:grid-cols-12 sm:items-start"
                  >
                    <div className="relative sm:col-span-4">
                      <Field label={`Produk ${index + 1}`} required>
                        <Input
                          value={activeRowKey === row.key ? productSearch : row.productLabel}
                          onFocus={() => {
                            setActiveRowKey(row.key);
                            setProductSearch(row.productLabel);
                          }}
                          onChange={(event) => {
                            setActiveRowKey(row.key);
                            setProductSearch(event.target.value);
                            if (row.productId) updateRow(row.key, { productId: "", productLabel: "" });
                          }}
                          placeholder="Cari nama atau SKU produk…"
                          aria-label={`Cari produk untuk baris ${index + 1}`}
                          autoComplete="off"
                        />
                      </Field>
                      {activeRowKey === row.key && (
                        <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                          {productLoading && <LoadingBlock label="Mencari produk…" />}
                          {productError && <p className="px-3 py-2 text-xs text-red-600">{productError}</p>}
                          {!productLoading && productOptions.length === 0 && (
                            <p className="px-3 py-2 text-xs text-slate-500">Produk tidak ditemukan.</p>
                          )}
                          {productOptions.map((product) => (
                            <button
                              key={product.id}
                              type="button"
                              onClick={() => selectProduct(row.key, product)}
                              className="block w-full px-3 py-2 text-left text-xs text-slate-800 hover:bg-teal-50 focus:outline-none focus-visible:bg-teal-50"
                            >
                              <span className="font-semibold">{product.sku ? `${product.sku} — ` : ""}{product.name}</span>
                              {product.baseUnitCode && (
                                <span className="ml-1 text-slate-500">({product.baseUnitCode})</span>
                              )}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="sm:col-span-2">
                      <Field label="Unit" required>
                        <Input
                          value={row.unitCode}
                          onChange={(event) => updateRow(row.key, { unitCode: event.target.value })}
                          placeholder="PCS"
                          aria-label={`Unit baris ${index + 1}`}
                        />
                      </Field>
                    </div>
                    <div className="sm:col-span-2">
                      <Field label="Min Qty" required>
                        <Input
                          type="number"
                          min="1"
                          step="1"
                          value={row.minQty}
                          onChange={(event) => updateRow(row.key, { minQty: event.target.value })}
                          aria-label={`Minimum quantity baris ${index + 1}`}
                        />
                      </Field>
                    </div>
                    <div className="sm:col-span-2">
                      <Field label="Harga" required>
                        <Input
                          type="number"
                          min="0"
                          step="1"
                          value={row.priceAmount}
                          onChange={(event) => updateRow(row.key, { priceAmount: event.target.value })}
                          aria-label={`Harga baris ${index + 1}`}
                        />
                      </Field>
                    </div>
                    <div className="sm:col-span-2">
                      <Field label="Catatan">
                        <Input
                          value={row.note}
                          onChange={(event) => updateRow(row.key, { note: event.target.value })}
                          placeholder="Opsional"
                          aria-label={`Catatan baris ${index + 1}`}
                        />
                      </Field>
                    </div>
                    <div className="sm:col-span-12 sm:text-right">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setRows((prev) => prev.filter((item) => item.key !== row.key));
                          if (activeRowKey === row.key) setActiveRowKey(null);
                        }}
                      >
                        Hapus baris
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <Field label="Alasan Perubahan" hint="Opsional, akan tercatat pada audit.">
              <Input
                value={priceReason}
                onChange={(event) => setPriceReason(event.target.value)}
                placeholder="Mis. promo bulanan"
              />
            </Field>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setPriceOpen(false)}>
                Batal
              </Button>
              <Button type="button" loading={priceSaving} onClick={() => void savePrices()} disabled={priceLoading}>
                Simpan Harga
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
