"use client";

import { useCallback, useEffect, useState } from "react";
import {
  apiGet,
  apiPost,
  apiPatch,
  apiPut,
  query,
  errorMessage,
} from "@/lib/api/client";
import {
  PageHeader,
  Card,
  LoadingBlock,
  EmptyState,
  ErrorBanner,
  Badge,
} from "@/components/ui/Layout";
import { DataTable, type Column } from "@/components/ui/Table";
import { Field, Input, Select } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { usePermissions } from "@/hooks/usePermissions";
import { formatRupiah, formatNumber } from "@/components/ui/format";

type PriceTier = {
  id?: string;
  unitCode: string;
  minQty: number;
  priceAmount: number;
};

type UnitMaster = {
  id?: string;
  code: string;
  name?: string;
  factor: number;
  isActive?: boolean;
};

type ProductUnitDto = {
  unit: { code: string; name?: string };
  factor: number;
  isDefault?: boolean;
};

type ProductDto = {
  id: string;
  sku: string;
  name: string;
  barcode?: string | null;
  /** Serializer API mengirim `baseUnit`; beberapa endpoint lama mengirim `baseUnitCode`. */
  baseUnitCode?: string;
  baseUnit?: { code: string; name?: string };
  units?: ProductUnitDto[];
  minStock?: number;
  moqBase?: number;
  costPrice?: number | null;
  isActive: boolean;
  stockBase: number;
  priceTiers?: PriceTier[];
};

type UnitRow = {
  code: string;
  name: string;
  factor: number;
};

type PriceUnitOption = {
  code: string;
  factor: number;
  label: string;
};

type ProductFormState = {
  sku: string;
  name: string;
  barcode: string;
  baseUnitCode: string;
  minStock: string;
  moqBase: string;
  costPrice: string;
  isActive: boolean;
};

type ProductPayload = {
  sku?: string;
  name: string;
  barcode?: string;
  baseUnitCode?: string;
  units?: { unitCode: string; factor: number; isDefault?: boolean }[];
  minStock?: number;
  moqBase?: number;
  costPrice?: number;
  isActive?: boolean;
};

/** Fallback lokal bila GET /api/units gagal. Faktor global bawaan. */
const FALLBACK_MASTER_UNITS: UnitMaster[] = [
  { code: "PCS", name: "Pieces", factor: 1 },
  { code: "LUSIN", name: "Lusin", factor: 12 },
  { code: "KARTON", name: "Karton", factor: 100 },
  { code: "BOX", name: "Box", factor: 1 },
  { code: "KG", name: "Kilogram", factor: 1 },
  { code: "DUS", name: "Dus", factor: 40 },
];

function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

function mergeMasterUnits(fetched: UnitMaster[]): UnitMaster[] {
  const merged = fetched.filter((unit) => normalizeCode(unit.code));
  const seen = new Set(merged.map((unit) => normalizeCode(unit.code)));
  for (const unit of FALLBACK_MASTER_UNITS) {
    const code = normalizeCode(unit.code);
    if (!seen.has(code)) {
      merged.push(unit);
      seen.add(code);
    }
  }
  return merged;
}

function baseCodeOf(product?: ProductDto | null): string {
  return (
    (product?.baseUnitCode && normalizeCode(product.baseUnitCode)) ||
    (product?.baseUnit?.code && normalizeCode(product.baseUnit.code)) ||
    "PCS"
  );
}

function buildPriceUnitOptions(
  product: ProductDto | null,
  tiers: PriceTier[]
): PriceUnitOption[] {
  if (!product) return [];
  const options: PriceUnitOption[] = [];
  const push = (code: string, factor: number) => {
    const clean = normalizeCode(code);
    const safeFactor = Number.isFinite(factor) && factor >= 1 ? Math.round(factor) : 1;
    if (!clean || options.some((option) => option.code === clean)) return;
    options.push({
      code: clean,
      factor: safeFactor,
      label: `${clean} (${safeFactor} pcs)`,
    });
  };

  push(baseCodeOf(product), 1);
  for (const unit of product.units ?? []) push(unit.unit?.code ?? "", unit.factor);
  // Tier lama mungkin memakai kode yang tidak lagi terdaftar di produk.
  for (const tier of tiers) push(tier.unitCode, 1);
  return options;
}

function factorOf(options: PriceUnitOption[], code: string): number {
  const clean = normalizeCode(code);
  return options.find((option) => option.code === clean)?.factor ?? 1;
}

const EMPTY_FORM: ProductFormState = {
  sku: "",
  name: "",
  barcode: "",
  baseUnitCode: "PCS",
  minStock: "0",
  moqBase: "1",
  costPrice: "",
  isActive: true,
};

function toNumber(value: string | number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function lowestPrice(tiers?: PriceTier[]): number | null {
  if (!tiers || tiers.length === 0) return null;
  return tiers.reduce<number | null>((lowest, tier) => {
    const price = Number(tier.priceAmount);
    if (!Number.isFinite(price)) return lowest;
    return lowest === null || price < lowest ? price : lowest;
  }, null);
}

export default function ProductsPage() {
  const toast = useToast();
  const { can, role } = usePermissions();
  const canViewCost = can("cost.view") || role === "OWNER";

  const [items, setItems] = useState<ProductDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductDto | null>(null);
  const [form, setForm] = useState<ProductFormState>(EMPTY_FORM);
  const [units, setUnits] = useState<UnitRow[]>([]);
  const [masterUnits, setMasterUnits] = useState<UnitMaster[]>(FALLBACK_MASTER_UNITS);
  const [savingProduct, setSavingProduct] = useState(false);

  const [priceModalOpen, setPriceModalOpen] = useState(false);
  const [priceProduct, setPriceProduct] = useState<ProductDto | null>(null);
  const [priceTiers, setPriceTiers] = useState<PriceTier[]>([]);
  const [priceLoading, setPriceLoading] = useState(false);
  const [savingPrices, setSavingPrices] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiGet<{ items: ProductDto[] }>(
        `/api/products${query({ search: debouncedSearch })}`
      );
      setItems(res.items ?? []);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const data = await apiGet<UnitMaster[] | { items?: UnitMaster[] }>("/api/units");
        const rows = Array.isArray(data) ? data : data?.items ?? [];
        if (active) setMasterUnits(mergeMasterUnits(rows));
      } catch {
        if (active) setMasterUnits(FALLBACK_MASTER_UNITS);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  function openCreate() {
    setEditingProduct(null);
    setForm(EMPTY_FORM);
    setUnits([]);
    setProductModalOpen(true);
  }

  function openEdit(product: ProductDto) {
    setEditingProduct(product);
    setForm({
      sku: product.sku,
      name: product.name,
      barcode: product.barcode ?? "",
      baseUnitCode: baseCodeOf(product),
      minStock: String(product.minStock ?? 0),
      moqBase: String(product.moqBase ?? 1),
      costPrice:
        canViewCost && product.costPrice != null ? String(product.costPrice) : "",
      isActive: product.isActive,
    });
    setUnits([]);
    setProductModalOpen(true);
  }

  async function saveProduct() {
    if (!form.name.trim()) {
      toast.error("Nama produk wajib diisi");
      return;
    }
    if (!editingProduct && !form.sku.trim()) {
      toast.error("SKU wajib diisi");
      return;
    }
    if (!editingProduct) {
      if (!form.baseUnitCode.trim()) {
        toast.error("Satuan dasar wajib dipilih");
        return;
      }
      for (const unit of units) {
        if (!unit.code.trim()) {
          toast.error("Pilih satuan untuk setiap unit tambahan");
          return;
        }
      }
      const codes = units.map((unit) => normalizeCode(unit.code));
      if (new Set(codes).size !== codes.length) {
        toast.error("Kode satuan tambahan tidak boleh duplikat");
        return;
      }
      if (codes.includes(normalizeCode(form.baseUnitCode))) {
        toast.error("Satuan dasar tidak boleh diulang sebagai unit tambahan");
        return;
      }
      for (const unit of units) {
        const factor = Number(unit.factor);
        if (!Number.isFinite(factor) || factor < 1) {
          toast.error(`Faktor ${normalizeCode(unit.code)} harus minimal 1`);
          return;
        }
        if (!Number.isInteger(factor)) {
          toast.error(`Faktor ${normalizeCode(unit.code)} harus bilangan bulat`);
          return;
        }
      }
    }

    setSavingProduct(true);
    try {
      if (editingProduct) {
        const payload: ProductPayload = {
          name: form.name.trim(),
          barcode: form.barcode.trim() || undefined,
          minStock: toNumber(form.minStock),
          moqBase: toNumber(form.moqBase),
          isActive: form.isActive,
        };
        if (canViewCost) {
          payload.costPrice = form.costPrice ? toNumber(form.costPrice) : undefined;
        }
        await apiPatch(`/api/products/${editingProduct.id}`, payload);
        toast.success("Produk diperbarui");
      } else {
        const payload: ProductPayload = {
          sku: form.sku.trim(),
          name: form.name.trim(),
          barcode: form.barcode.trim() || undefined,
          baseUnitCode: form.baseUnitCode,
          minStock: toNumber(form.minStock),
          moqBase: toNumber(form.moqBase),
          isActive: form.isActive,
        };
        if (canViewCost && form.costPrice) {
          payload.costPrice = toNumber(form.costPrice);
        }
        if (units.length > 0) {
          payload.units = units.map((unit) => ({
            unitCode: normalizeCode(unit.code),
            factor: Number(unit.factor),
            isDefault: false,
          }));
        }
        await apiPost("/api/products", payload);
        toast.success("Produk ditambahkan");
      }
      setProductModalOpen(false);
      await loadProducts();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSavingProduct(false);
    }
  }

  async function openPrices(product: ProductDto) {
    setPriceProduct(product);
    setPriceTiers([]);
    setPriceModalOpen(true);
    setPriceLoading(true);
    try {
      const res = await apiGet<{ priceTiers: PriceTier[] }>(
        `/api/products/${product.id}/prices`
      );
      setPriceTiers(
        (res.priceTiers ?? []).map((tier) => ({
          id: tier.id,
          unitCode: normalizeCode(tier.unitCode),
          minQty: toNumber(tier.minQty),
          priceAmount: toNumber(tier.priceAmount),
        }))
      );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPriceLoading(false);
    }
  }

  function updateTier(index: number, patch: Partial<PriceTier>) {
    setPriceTiers((current) =>
      current.map((tier, i) => (i === index ? { ...tier, ...patch } : tier))
    );
  }

  function addTier() {
    setPriceTiers((current) => [
      ...current,
      {
        unitCode: baseCodeOf(priceProduct),
        minQty: 1,
        priceAmount: 0,
      },
    ]);
  }

  function removeTier(index: number) {
    setPriceTiers((current) => current.filter((_, i) => i !== index));
  }

  async function savePrices() {
    if (!priceProduct) return;
    if (priceTiers.some((tier) => !tier.unitCode.trim())) {
      toast.error("Unit harga wajib diisi");
      return;
    }
    if (priceTiers.some((tier) => toNumber(tier.minQty) < 1)) {
      toast.error("Min. qty harga harus minimal 1");
      return;
    }
    setSavingPrices(true);
    try {
      await apiPut(`/api/products/${priceProduct.id}/prices`, {
        priceTiers: priceTiers.map((tier) => ({
          unitCode: tier.unitCode.trim().toUpperCase(),
          minQty: toNumber(tier.minQty),
          priceAmount: toNumber(tier.priceAmount),
        })),
      });
      toast.success("Harga produk disimpan");
      setPriceModalOpen(false);
      await loadProducts();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSavingPrices(false);
    }
  }

  const columns: Column<ProductDto>[] = [
    {
      key: "sku",
      label: "SKU",
      render: (product) => <span className="font-mono text-xs">{product.sku}</span>,
    },
    {
      key: "name",
      label: "Nama",
      render: (product) => (
        <div>
          <div className="font-medium">{product.name}</div>
          <div className="text-xs text-slate-500">
            Unit dasar: {baseCodeOf(product)}
          </div>
        </div>
      ),
    },
    {
      key: "barcode",
      label: "Barcode",
      render: (product) =>
        product.barcode ? (
          <span className="font-mono text-xs">{product.barcode}</span>
        ) : (
          <span className="text-slate-400">-</span>
        ),
    },
    {
      key: "stockBase",
      label: "Stok",
      align: "right",
      render: (product) => formatNumber(product.stockBase),
    },
    {
      key: "price",
      label: "Harga Terendah",
      align: "right",
      render: (product) => {
        const lowest = lowestPrice(product.priceTiers);
        return lowest === null ? (
          <span className="text-slate-400">-</span>
        ) : (
          formatRupiah(lowest)
        );
      },
    },
    {
      key: "status",
      label: "Status",
      render: (product) => (
        <Badge tone={product.isActive ? "green" : "slate"}>
          {product.isActive ? "Aktif" : "Nonaktif"}
        </Badge>
      ),
    },
    {
      key: "actions",
      label: "Aksi",
      render: (product) => (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => openEdit(product)}>
            Edit
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void openPrices(product)}
          >
            Atur Harga
          </Button>
        </div>
      ),
    },
  ];

  const priceUnitOptions = buildPriceUnitOptions(priceProduct, priceTiers);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Produk"
        subtitle="Kelola produk, stok, dan harga jual"
        actions={<Button onClick={openCreate}>Tambah Produk</Button>}
      />

      <Card>
        <div className="space-y-4">
          <div className="max-w-sm">
            <Field label="Cari produk">
              <Input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Cari SKU atau nama..."
              />
            </Field>
          </div>

          {error && (
            <ErrorBanner message={error} onRetry={() => void loadProducts()} />
          )}

          {loading ? (
            <LoadingBlock />
          ) : items.length === 0 && !error ? (
            <EmptyState
              title="Belum ada produk"
              description="Tambahkan produk pertama untuk mulai mengelola stok dan harga."
            />
          ) : (
            <DataTable
              columns={columns}
              rows={items}
              rowKey={(product) => product.id}
              emptyTitle="Belum ada produk"
            />
          )}
        </div>
      </Card>

      <Modal
        open={productModalOpen}
        onClose={() => setProductModalOpen(false)}
        title={editingProduct ? "Edit Produk" : "Tambah Produk"}
        width="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="SKU" required>
              <Input
                value={form.sku}
                onChange={(event) =>
                  setForm((current) => ({ ...current, sku: event.target.value }))
                }
                disabled={Boolean(editingProduct)}
                placeholder="Contoh: P-001"
              />
            </Field>
            <Field label="Nama" required>
              <Input
                value={form.name}
                onChange={(event) =>
                  setForm((current) => ({ ...current, name: event.target.value }))
                }
                placeholder="Nama produk"
              />
            </Field>
            <Field label="Barcode">
              <Input
                value={form.barcode}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    barcode: event.target.value,
                  }))
                }
                placeholder="Opsional"
              />
            </Field>
            <Field label="Unit dasar">
              <Select
                value={form.baseUnitCode}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    baseUnitCode: event.target.value,
                  }))
                }
                disabled={Boolean(editingProduct)}
              >
                {masterUnits.map((unit) => (
                  <option key={unit.code} value={unit.code}>
                    {unit.code} — {unit.name} ({formatNumber(unit.factor)} pcs)
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Min. Stok">
              <Input
                type="number"
                min={0}
                value={form.minStock}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    minStock: event.target.value,
                  }))
                }
              />
            </Field>
            <Field label="MOQ (base)">
              <Input
                type="number"
                min={0}
                value={form.moqBase}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    moqBase: event.target.value,
                  }))
                }
              />
            </Field>
            {canViewCost && (
              <Field
                label="Harga Modal (Rp)"
                hint={form.costPrice ? formatRupiah(toNumber(form.costPrice)) : undefined}
              >
                <Input
                  type="number"
                  min={0}
                  value={form.costPrice}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      costPrice: event.target.value,
                    }))
                  }
                  placeholder="Opsional"
                />
              </Field>
            )}
            <Field label="Status">
              <Select
                value={form.isActive ? "active" : "inactive"}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    isActive: event.target.value === "active",
                  }))
                }
              >
                <option value="active">Aktif</option>
                <option value="inactive">Nonaktif</option>
              </Select>
            </Field>
          </div>

          {!editingProduct && (
            <div className="space-y-2 border-t border-slate-100 pt-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-700">
                  Unit tambahan (opsional)
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setUnits((current) => [
                      ...current,
                      { code: "", name: "", factor: 1 },
                    ])
                  }
                >
                  Tambah Unit
                </Button>
              </div>
              {units.length > 0 ? (
                <div className="space-y-2">
                  {units.map((unit, index) => (
                    <div
                      key={index}
                      className="grid grid-cols-2 gap-2 sm:grid-cols-[1.2fr_1fr_auto]"
                    >
                      <Field label="Satuan">
                        <Select
                          value={unit.code}
                          onChange={(event) => {
                            const code = normalizeCode(event.target.value);
                            const master = masterUnits.find(
                              (candidate) => normalizeCode(candidate.code) === code
                            );
                            setUnits((current) =>
                              current.map((row, i) =>
                                i === index
                                  ? {
                                      ...row,
                                      code,
                                      name: master?.name ?? code,
                                      factor: master?.factor ?? 1,
                                    }
                                  : row
                              )
                            );
                          }}
                        >
                          <option value="">Pilih satuan</option>
                          {masterUnits.map((master) => (
                            <option key={master.code} value={master.code}>
                              {master.code} — {master.name} ({formatNumber(master.factor)} pcs)
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Faktor (base)" hint={`= ${formatNumber(unit.factor)} pcs`}>
                        <Input
                          type="number"
                          min={1}
                          value={unit.factor}
                          onChange={(event) =>
                            setUnits((current) =>
                              current.map((row, i) =>
                                i === index
                                  ? {
                                      ...row,
                                      factor: toNumber(event.target.value),
                                    }
                                  : row
                              )
                            )
                          }
                        />
                      </Field>
                      <div className="flex items-end">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setUnits((current) =>
                              current.filter((_, i) => i !== index)
                            )
                          }
                          aria-label={`Hapus unit ${index + 1}`}
                        >
                          Hapus
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Belum ada unit tambahan. Produk menggunakan unit dasar saja.
                </p>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <Button
              variant="outline"
              onClick={() => setProductModalOpen(false)}
              disabled={savingProduct}
            >
              Batal
            </Button>
            <Button
              onClick={() => void saveProduct()}
              loading={savingProduct}
            >
              Simpan
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={priceModalOpen}
        onClose={() => setPriceModalOpen(false)}
        title="Atur Harga"
        width="max-w-2xl"
      >
        <div className="space-y-4">
          {priceProduct && (
            <p className="text-sm text-slate-500">
              Produk: <span className="font-semibold">{priceProduct.name}</span> (
              {priceProduct.sku})
            </p>
          )}

          {priceLoading ? (
            <LoadingBlock label="Memuat harga…" />
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-700">
                  Tier harga
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addTier}
                >
                  Tambah Baris
                </Button>
              </div>

              {priceTiers.length === 0 ? (
                <EmptyState
                  title="Belum ada tier harga"
                  description="Tambahkan baris untuk menentukan harga per unit dan minimum qty."
                />
              ) : (
                <div className="space-y-2">
                  {priceTiers.map((tier, index) => (
                    <div
                      key={tier.id ?? `tier-${index}`}
                      className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]"
                    >
                      <Field
                        label="Unit"
                        hint={`≈ ${formatRupiah(Math.round(Number(tier.priceAmount) / factorOf(priceUnitOptions, tier.unitCode)))}/pcs`}
                      >
                        <Select
                          value={tier.unitCode}
                          onChange={(event) =>
                            updateTier(index, { unitCode: normalizeCode(event.target.value) })
                          }
                        >
                          {priceUnitOptions.map((option) => (
                            <option key={option.code} value={option.code}>
                              {option.label}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Min. Qty">
                        <Input
                          type="number"
                          min={1}
                          value={tier.minQty}
                          onChange={(event) =>
                            updateTier(index, {
                              minQty: toNumber(event.target.value),
                            })
                          }
                        />
                      </Field>
                      <Field
                        label="Harga (Rp)"
                        hint={formatRupiah(tier.priceAmount)}
                      >
                        <Input
                          type="number"
                          min={0}
                          value={tier.priceAmount}
                          onChange={(event) =>
                            updateTier(index, {
                              priceAmount: toNumber(event.target.value),
                            })
                          }
                        />
                      </Field>
                      <div className="flex items-end">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => removeTier(index)}
                          aria-label={`Hapus tier ${index + 1}`}
                        >
                          Hapus
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <Button
              variant="outline"
              onClick={() => setPriceModalOpen(false)}
              disabled={savingPrices}
            >
              Batal
            </Button>
            <Button
              onClick={() => void savePrices()}
              loading={savingPrices}
              disabled={priceLoading}
            >
              Simpan Harga
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
