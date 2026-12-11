"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CameraScanner } from "@/components/kasir/CameraScanner";
import { CartPanel } from "@/components/kasir/CartPanel";
import { PaymentModal, type PaymentSelection } from "@/components/kasir/PaymentModal";
import { creditAvailableOf } from "@/components/kasir/PaymentPanel";
import { ProductModal } from "@/components/kasir/ProductModal";
import { Receipt, type ReceiptData } from "@/components/kasir/Receipt";
import { cartToSaleItems, useCart } from "@/components/kasir/useCart";
import { ErrorBanner } from "@/components/ui/Layout";
import { Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { formatRupiah } from "@/components/ui/format";
import {
  ApiClientError,
  NetworkError,
  apiGet,
  apiPost,
  errorMessage,
  query as buildQuery,
} from "@/lib/api/client";
import { isPlausibleScan, normalizeScanCode } from "@/lib/barcode";
import { createId } from "@/lib/uuid";
import { cacheMaster, enqueueSale, idbGetAll, nextSaleCode } from "@/hooks/idb";
import { useSession } from "@/components/auth/SessionProvider";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useSyncQueue } from "@/hooks/useSyncQueue";
import type {
  CustomerDto,
  LocalSale,
  ProductDto,
  SaleDetailDto,
  SaleInput,
  SaleItemDto,
} from "@/types/api";

interface SettingEntry {
  key: string;
  value?: string | number | null;
}

interface SettingsPayload {
  items?: SettingEntry[] | null;
  settings?: SettingEntry[] | Record<string, unknown> | null;
  values?: Record<string, unknown> | null;
  storeName?: string;
  storeAddress?: string;
  thermalWidth?: string | number;
  [key: string]: unknown;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

function settingText(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function collectSetting(data: SettingsPayload, keys: readonly string[]): string | undefined {
  const values = asRecord(data.values);
  if (values) {
    for (const key of keys) {
      const found = settingText(values[key]);
      if (found) return found;
    }
  }

  for (const listKey of ["items", "settings"] as const) {
    const raw = data[listKey];
    if (!Array.isArray(raw)) continue;
    for (const entry of raw) {
      const row = asRecord(entry);
      if (!row || typeof row.key !== "string" || !keys.includes(row.key)) continue;
      const found = settingText(row.value);
      if (found) return found;
    }
  }

  const settingsRecord = asRecord(data.settings);
  if (settingsRecord) {
    for (const key of keys) {
      const found = settingText(settingsRecord[key]);
      if (found) return found;
    }
  }

  const root = asRecord(data);
  if (root) {
    for (const key of keys) {
      const found = settingText(root[key]);
      if (found) return found;
    }
  }

  return undefined;
}

function isProduct(value: unknown): value is ProductDto {
  const row = asRecord(value);
  return !!row && typeof row.id === "string" && typeof row.name === "string";
}

interface CustomerListData {
  items: CustomerDto[];
}

function isCustomerListData(value: unknown): value is CustomerListData {
  return !!value && typeof value === "object" && Array.isArray((value as CustomerListData).items);
}

function matchesCustomer(customer: CustomerDto, term: string): boolean {
  const needle = term.toLowerCase();
  return [customer.name, customer.code, customer.phone ?? ""].some((value) =>
    value.toLowerCase().includes(needle)
  );
}

function CameraIcon() {
  return (
    <svg
      aria-hidden
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

function ScanIcon() {
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-blue-700"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M4 12h16" />
    </svg>
  );
}

export default function KasirPage() {
  const { user } = useSession();
  const online = useOnlineStatus();
  const { pendingCount, flush } = useSyncQueue();
  const toast = useToast();

  const [storeName, setStoreName] = useState("POS GROSIR");
  const [storeAddress, setStoreAddress] = useState<string | undefined>();
  const [thermalWidth, setThermalWidth] = useState<58 | 80>(58);

  const [customer, setCustomer] = useState<CustomerDto | null>(null);
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerResults, setCustomerResults] = useState<CustomerDto[]>([]);
  const [customerLoading, setCustomerLoading] = useState(false);
  const customerSearchRef = useRef<HTMLInputElement>(null);
  const cart = useCart({ customer, online });
  const {
    lines,
    addProduct,
    updateLine,
    removeLine,
    clear,
    globalDiscount,
    subtotal,
    lineDiscount,
    total,
    issues,
    priceLoading,
  } = cart;

  const [scanValue, setScanValue] = useState("");
  const [productQuery, setProductQuery] = useState("");
  const [productOpen, setProductOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);

  const scanRef = useRef<HTMLInputElement>(null);
  const hidBufferRef = useRef<{ text: string; lastAt: number }>({ text: "", lastAt: 0 });
  const lastHidScanRef = useRef<{ code: string; at: number }>({ code: "", at: 0 });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await apiGet<SettingsPayload | null>("/api/settings", { quiet: true });
        if (cancelled || !data) return;

        setStoreName(
          collectSetting(data, ["store_name", "storeName", "nama_toko"]) ?? "POS GROSIR"
        );
        setStoreAddress(
          collectSetting(data, ["store_address", "storeAddress", "alamat_toko"])
        );
        setThermalWidth(
          collectSetting(data, ["thermal_width", "thermalWidth"]) === "80" ? 80 : 58
        );
      } catch {
        // Fallback sudah di-set: POS GROSIR / 58 mm.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (receipt || productOpen || paymentOpen || cameraOpen) return;
    scanRef.current?.focus();
  }, [receipt, productOpen, paymentOpen, cameraOpen]);

  useEffect(() => {
    if (!customerPickerOpen) return;
    const term = customerQuery.trim();
    if (!term) {
      setCustomerResults([]);
      setCustomerLoading(false);
      return;
    }

    let cancelled = false;
    setCustomerLoading(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          let items: CustomerDto[];
          if (online) {
            const data = await apiGet<unknown>(
              `/api/customers${buildQuery({ pageSize: 50, search: term })}`,
              { quiet: true }
            );
            if (!isCustomerListData(data)) {
              if (!cancelled) setCustomerResults([]);
              return;
            }
            items = data.items;
            void cacheMaster({ customers: items }).catch(() => undefined);
          } else {
            const cached = await idbGetAll<CustomerDto>("customers");
            items = cached.filter((item) => matchesCustomer(item, term));
          }
          if (!cancelled) setCustomerResults(items);
        } catch {
          if (!cancelled) setCustomerResults([]);
        } finally {
          if (!cancelled) setCustomerLoading(false);
        }
      })();
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [customerPickerOpen, customerQuery, online]);

  useEffect(() => {
    if (!customerPickerOpen) return;
    const frame = window.requestAnimationFrame(() => customerSearchRef.current?.focus());
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCustomerPickerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKey);
    };
  }, [customerPickerOpen]);

  const openProduct = useCallback((query = "") => {
    setProductQuery(query);
    setProductOpen(true);
  }, []);

  const findProduct = useCallback(
    async (code: string): Promise<ProductDto | null> => {
      if (online) {
        try {
          const data = await apiGet<unknown>(
            `/api/products/barcode/${encodeURIComponent(code)}`,
            { quiet: true }
          );
          const root = asRecord(data);
          const candidate = root?.product ?? data;
          if (isProduct(candidate)) return candidate;
        } catch {
          // Jatuh ke cache lokal.
        }
      }

      const cached = await idbGetAll<ProductDto>("products").catch(
        () => [] as ProductDto[]
      );
      const needle = code.toLowerCase();
      return (
        cached.find(
          (product) =>
            product.barcode === code ||
            product.sku.toUpperCase() === code.toUpperCase() ||
            product.name.toLowerCase().includes(needle)
        ) ?? null
      );
    },
    [online]
  );

  const handleScan = useCallback(
    async (raw: string) => {
      const code = normalizeScanCode(raw);
      if (!code) return;

      const product = await findProduct(code);
      if (!product) {
        toast.error(`Barang tidak ditemukan: ${code}`);
        openProduct(code);
        return;
      }

      addProduct(product);
      toast.success(`${product.name} masuk keranjang`);
      if (!cameraOpen) window.setTimeout(() => scanRef.current?.focus(), 0);
    },
    [findProduct, addProduct, openProduct, toast, cameraOpen]
  );

  // Scanner HID (USB/Bluetooth) mengetik seperti keyboard. Saat fokus tidak di
  // field input, tangkap buffer global: jeda antar-ketikan <= 50 ms lalu Enter.
  useEffect(() => {
    if (cameraOpen || paymentOpen || productOpen || customerPickerOpen || receipt) return;

    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.altKey || event.metaKey) return;

      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }

      const now = Date.now();
      const buffer = hidBufferRef.current;

      if (event.key === "Enter") {
        const code = normalizeScanCode(buffer.text);
        hidBufferRef.current = { text: "", lastAt: 0 };
        if (!isPlausibleScan(code)) return;
        event.preventDefault();
        const last = lastHidScanRef.current;
        if (last.code === code && now - last.at < 500) return;
        lastHidScanRef.current = { code, at: now };
        void handleScan(code);
        return;
      }

      if (event.key.length !== 1) return;
      const fast = buffer.text.length > 0 && now - buffer.lastAt <= 50;
      hidBufferRef.current = {
        text: fast ? buffer.text + event.key : event.key,
        lastAt: now,
      };
    };

    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [cameraOpen, paymentOpen, productOpen, customerPickerOpen, receipt, handleScan]);

  const handleAddFromModal = useCallback(
    (product: ProductDto) => {
      addProduct(product);
      setProductOpen(false);
      toast.success(`${product.name} masuk keranjang`);
      window.setTimeout(() => scanRef.current?.focus(), 0);
    },
    [addProduct, toast]
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "F2") {
        event.preventDefault();
        if (receipt || paymentOpen || cameraOpen) return;
        if (productOpen) {
          setProductOpen(false);
          window.setTimeout(() => scanRef.current?.focus(), 0);
        } else {
          openProduct("");
        }
        return;
      }

      if (event.key === "F12") {
        event.preventDefault();
        if (receipt || paymentOpen || lines.length === 0) return;
        setProductOpen(false);
        setCustomerPickerOpen(false);
        setPaymentOpen(true);
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [receipt, paymentOpen, productOpen, lines.length, openProduct, cameraOpen]);

  const resetAll = useCallback(() => {
    clear();
    setCustomer(null);
    setReceipt(null);
    setScanValue("");
    setProductQuery("");
    setProductOpen(false);
    setPaymentOpen(false);
    setCustomerPickerOpen(false);
    setCustomerQuery("");
    setCameraOpen(false);
    setFormError(null);
    setSubmitting(false);
    window.setTimeout(() => scanRef.current?.focus(), 0);
  }, [clear]);

  const submitPayment = useCallback(
    async (selection: PaymentSelection) => {
      if (submitting || lines.length === 0) return;

      setSubmitting(true);
      setFormError(null);

      const occurredAt = new Date();
      const id = createId();
      let code: string;
      try {
        code = await nextSaleCode(occurredAt);
      } catch (cause) {
        const message = `Gagal membuat nomor transaksi: ${errorMessage(cause)}`;
        setFormError(message);
        toast.error(message);
        setSubmitting(false);
        return;
      }

      const note = selection.note.trim();
      const input: SaleInput = {
        id,
        code,
        occurredAt: occurredAt.toISOString(),
        customerId: selection.customer?.id ?? null,
        paymentType: selection.paymentType,
        globalDiscount,
        note,
        items: cartToSaleItems(lines),
        total,
        initialPayment: {
          id: createId(),
          method: selection.method,
          amount: selection.amount,
        },
      };
      const payload = {
        ...input,
        initialPayment: {
          ...input.initialPayment,
          occurredAt: input.occurredAt,
          note: note || undefined,
        },
      };

      const snapshotItems: SaleItemDto[] = lines.map((line) => ({
        productId: line.product.id,
        productName: line.product.name,
        sku: line.product.sku,
        unitCode: line.unitCode,
        qtyUnit: line.qtyUnit,
        qtyBase: line.qtyBase,
        unitPrice: line.price.unitPrice,
        priceAmount: line.price.priceAmount,
        tierUnitCode: line.price.tierUnitCode,
        discount: line.discount,
        total: line.amount,
      }));
      const snapshot: LocalSale = {
        id,
        code,
        occurredAt: input.occurredAt,
        total,
        customerName: selection.customer?.name ?? null,
        paymentType: selection.paymentType,
        items: snapshotItems,
        printCount: 0,
        pending: true,
      };

      const makeReceipt = (
        receiptId: string,
        receiptCode: string,
        pending: boolean
      ): ReceiptData => ({
        id: receiptId,
        code: receiptCode,
        occurredAt: input.occurredAt,
        cashier: user?.name ?? "",
        items: lines.map((line) => ({
          name: line.product.name,
          qtyUnit: line.qtyUnit,
          unitCode: line.unitCode,
          qtyBase: line.qtyBase,
          baseUnit: line.product.baseUnit.code,
          subtotal: line.amount,
        })),
        total,
        methodLabel: selection.label,
        paymentType: selection.paymentType,
        cashReceived: selection.cashReceived,
        change: selection.change,
        debt: selection.debt,
        dueDate: selection.dueDate,
        customerName: selection.customer?.name ?? null,
        note: note || undefined,
        pending,
      });

      try {
        if (!online) throw new NetworkError();

        const result = await apiPost<{ sale?: Partial<SaleDetailDto> }>(
          "/api/sales",
          payload
        );
        const stored = result?.sale ?? {};
        setReceipt(makeReceipt(stored.id ?? id, stored.code ?? code, false));
        toast.success("Transaksi berhasil disimpan");
      } catch (cause) {
        if (cause instanceof NetworkError || !online) {
          try {
            await enqueueSale(payload, snapshot);
            setReceipt(makeReceipt(id, code, true));
            toast.warning("Menunggu sinkron — transaksi disimpan di antrean");
            void flush();
          } catch (queueError) {
            const message = `Transaksi gagal disimpan: ${errorMessage(queueError)}`;
            setFormError(message);
            toast.error(message);
            setSubmitting(false);
            return;
          }
        } else {
          const detail =
            cause instanceof ApiClientError && Object.keys(cause.fields).length > 0
              ? ` (${Object.values(cause.fields).join("; ")})`
              : "";
          const message = `${errorMessage(cause)}${detail}`;
          setFormError(message);
          toast.error(message);
          setSubmitting(false);
          return;
        }
      }

      setPaymentOpen(false);
      clear();
      setCustomer(null);
      setSubmitting(false);
    },
    [
      submitting,
      lines,
      globalDiscount,
      total,
      online,
      user?.name,
      toast,
      clear,
      flush,
    ]
  );

  return (
    <div className="min-h-dvh bg-slate-50 font-[family-name:var(--font-inter)] text-slate-900">
      <header className="border-b border-slate-200 bg-white shadow-sm">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-3 py-3 sm:px-5 lg:px-6">
          <div className="min-w-0">
            <p className="text-[0.7rem] font-extrabold uppercase tracking-[0.2em] text-blue-600">
              Kasir
            </p>
            <h1 className="truncate text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              {storeName}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex min-h-9 items-center rounded-full bg-slate-900 px-3 text-sm font-bold text-white">
              {user?.name ?? ""}
            </span>
            <span className="inline-flex min-h-9 items-center rounded-full bg-emerald-50 px-3 text-sm font-bold text-emerald-800 ring-1 ring-emerald-200">
              Shift Aktif
            </span>
            <span
              role="status"
              aria-label={online ? "Status: online" : "Status: offline"}
              className={`inline-flex min-h-9 items-center rounded-full px-3 text-sm font-bold ${
                online
                  ? "bg-blue-50 text-blue-800 ring-1 ring-blue-200"
                  : "bg-red-50 text-red-800 ring-1 ring-red-200"
              }`}
            >
              <span aria-hidden className="mr-1.5">
                ●
              </span>
              {online ? "Online" : "Offline"}
            </span>
            {pendingCount > 0 && (
              <Link
                href="/antrean"
                className="inline-flex min-h-9 items-center rounded-full bg-amber-100 px-3 text-sm font-bold text-amber-900 ring-1 ring-amber-200 hover:bg-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
              >
                {pendingCount} antrean
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-3 pb-10 pt-4 sm:px-5 lg:px-6">
        {receipt ? (
          <Receipt
            data={receipt}
            storeName={storeName}
            storeAddress={storeAddress}
            thermalWidth={thermalWidth}
            onNew={resetAll}
          />
        ) : (
          <>
            {formError && (
              <ErrorBanner message={formError} onRetry={() => setFormError(null)} />
            )}

            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
              <div className="min-w-0 space-y-4">
                <section
                  aria-label="Pemindaian barcode"
                  className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-stretch">
                    <label className="relative block flex-1">
                      <span className="sr-only">Scan barcode atau ketik SKU/nama</span>
                      <ScanIcon />
                      <input
                        id="scan-input"
                        ref={scanRef}
                        type="text"
                        value={scanValue}
                        onChange={(event) => setScanValue(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter") return;
                          event.preventDefault();
                          const code = event.currentTarget.value;
                          setScanValue("");
                          void handleScan(code);
                        }}
                        placeholder="Scan barcode atau ketik SKU/nama…"
                        autoComplete="off"
                        autoFocus
                        className="min-h-14 w-full rounded-xl border-2 border-blue-200 bg-blue-50/40 pl-12 pr-4 text-lg font-semibold text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-blue-100"
                      />
                    </label>

                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => openProduct("")}
                        className="min-h-14 flex-1 rounded-xl bg-blue-700 px-4 text-base font-extrabold tracking-wide text-white shadow-sm hover:bg-blue-800 focus:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 sm:flex-none sm:px-6 sm:text-lg"
                      >
                        Menu Produk [F2]
                      </button>
                      <button
                        type="button"
                        onClick={() => setCameraOpen(true)}
                        aria-haspopup="dialog"
                        className="inline-flex min-h-14 flex-1 items-center justify-center gap-2 rounded-xl border-2 border-blue-700 bg-white px-4 text-base font-extrabold text-blue-800 hover:bg-blue-50 focus:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 sm:flex-none"
                      >
                        <CameraIcon />
                        Scan Kamera
                      </button>
                    </div>
                  </div>

                  <p className="mt-2 text-xs font-semibold leading-relaxed text-slate-500">
                    Scanner HID/USB/Bluetooth: hubungkan lewat Bluetooth di pengaturan perangkat
                    (dikenali sebagai keyboard). Tanpa alat? Gunakan Scan Kamera.
                  </p>
                </section>

                <div
                  className={`min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 ${
                    lines.length > 0
                      ? "lg:max-h-[calc(100dvh-16rem)] lg:overflow-y-auto"
                      : "lg:max-h-none"
                  }`}
                >
                  <CartPanel
                    lines={lines}
                    issues={issues}
                    subtotal={subtotal}
                    lineDiscount={lineDiscount}
                    globalDiscount={globalDiscount}
                    total={total}
                    priceLoading={priceLoading}
                    customerName={customer?.name}
                    onQtyChange={(key, qty) => updateLine(key, { qtyUnit: qty })}
                    onUnitChange={(key, unitCode) => updateLine(key, { unitCode })}
                    onDiscountChange={(key, discount) => updateLine(key, { discount })}
                    onRemove={removeLine}
                    onOpenProducts={() => openProduct("")}
                  />
                </div>
              </div>

              <aside className="min-w-0 lg:sticky lg:top-4">
                <section
                  aria-label="Ringkasan pembayaran"
                  className="sticky bottom-0 z-30 -mx-3 border-t border-slate-200 bg-white/95 px-3 py-3 shadow-[0_-8px_24px_rgba(15,23,42,0.08)] backdrop-blur sm:-mx-5 sm:px-5 lg:static lg:z-auto lg:mx-0 lg:rounded-2xl lg:border lg:bg-white lg:p-4 lg:shadow-sm lg:backdrop-blur-none"
                >
                  <div className="mx-auto max-w-6xl space-y-4">
                    <div className="flex flex-wrap items-end justify-between gap-2">
                      <div aria-live="polite" className="min-w-0">
                        <p className="text-[0.65rem] font-extrabold uppercase tracking-[0.18em] text-blue-600">
                          Total Tagihan
                        </p>
                        <p className="mt-1 truncate text-lg font-bold leading-none tabular-nums tracking-tight text-blue-950 sm:text-xl lg:text-xl xl:text-xl">
                          {formatRupiah(total)}
                        </p>
                      </div>
                      <div className="relative min-w-0 text-right">
                        <button
                          type="button"
                          onClick={() => setCustomerPickerOpen((v) => !v)}
                          aria-haspopup="dialog"
                          aria-expanded={customerPickerOpen}
                          aria-label="Pilih pelanggan untuk transaksi ini"
                          className="min-h-10 max-w-full truncate rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:border-blue-500 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 sm:text-sm"
                        >
                          {customer?.name ?? "Pelanggan umum"} ▾
                        </button>
                        <p className="mt-1 text-[0.7rem] font-semibold text-slate-500">
                          {lines.length} item
                        </p>
                        {customerPickerOpen && (
                          <div
                            role="dialog"
                            aria-label="Pilih pelanggan"
                            className="absolute right-0 top-full z-40 mt-2 w-[min(18rem,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-2 text-left shadow-lg"
                          >
                            <Input
                              ref={customerSearchRef}
                              type="search"
                              value={customerQuery}
                              onChange={(event) => setCustomerQuery(event.target.value)}
                              placeholder="Cari nama / kode pelanggan"
                              className="min-h-11"
                              aria-label="Cari pelanggan"
                            />
                            <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
                              <button
                                type="button"
                                onClick={() => {
                                  setCustomer(null);
                                  setCustomerPickerOpen(false);
                                  setCustomerQuery("");
                                }}
                                className="min-h-11 w-full rounded-lg px-2 text-left text-xs font-bold text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 sm:text-sm"
                              >
                                Pelanggan umum
                              </button>
                              {customerLoading ? (
                                <p className="px-2 py-2 text-xs font-semibold text-slate-500">
                                  Mencari pelanggan…
                                </p>
                              ) : customerResults.length === 0 ? (
                                <p className="px-2 py-2 text-xs font-semibold text-slate-500">
                                  Ketik nama/kode untuk mencari.
                                </p>
                              ) : (
                                customerResults.map((item) => (
                                  <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => {
                                      setCustomer(item);
                                      setCustomerPickerOpen(false);
                                      setCustomerQuery("");
                                    }}
                                    className="min-h-11 w-full rounded-lg px-2 text-left text-xs font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 sm:text-sm"
                                  >
                                    <span className="block truncate">{item.name}</span>
                                    <span className="block truncate text-[0.7rem] font-medium text-slate-500">
                                      {item.code} · sisa {formatRupiah(creditAvailableOf(item))}
                                    </span>
                                  </button>
                                ))
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={lines.length === 0 || submitting}
                      onClick={() => {
                        setProductOpen(false);
                        setCustomerPickerOpen(false);
                        setPaymentOpen(true);
                      }}
                      className="min-h-16 w-full rounded-2xl bg-emerald-500 text-base font-extrabold tracking-wide text-white shadow-lg shadow-emerald-200 hover:bg-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 disabled:shadow-none sm:text-lg"
                    >
                      BAYAR SEKARANG [F12]
                    </button>

                    {!online && (
                      <p className="rounded-lg bg-amber-100 px-3 py-1.5 text-center text-[0.8rem] font-bold text-amber-900">
                        Offline — akan disimpan di antrean
                      </p>
                    )}
                  </div>
                </section>
              </aside>
            </div>
          </>
        )}
      </main>

      <CameraScanner
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onDetected={(code) => {
          setCameraOpen(false);
          void handleScan(code);
        }}
      />

      <ProductModal
        open={productOpen}
        initialQuery={productQuery}
        online={online}
        onClose={() => {
          setProductOpen(false);
          window.setTimeout(() => scanRef.current?.focus(), 0);
        }}
        onAdd={handleAddFromModal}
      />

      <PaymentModal
        open={paymentOpen}
        total={total}
        customer={customer}
        online={online}
        onClose={() => {
          if (!submitting) setPaymentOpen(false);
        }}
        onCustomerChange={setCustomer}
        onSubmit={(selection) => void submitPayment(selection)}
      />
    </div>
  );
}
