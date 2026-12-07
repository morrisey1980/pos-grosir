// lib/api/validate.ts — validasi input di boundary (Zod), §3.1

import { z } from "zod";
import { AppError } from "./errors";

function zodFields(err: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "_";
    if (!fields[key]) fields[key] = issue.message;
  }
  return fields;
}

/** Baca & parse body JSON lalu validasi. Gagal → 400 VALIDATION_ERROR + fields. */
export async function validate<T extends z.ZodTypeAny>(
  req: Request,
  schema: T
): Promise<z.infer<T>> {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    throw new AppError("VALIDATION_ERROR", "Body harus berupa JSON valid", {
      fields: { _: "JSON tidak valid" },
    });
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new AppError("VALIDATION_ERROR", "Data tidak valid", {
      fields: zodFields(parsed.error),
    });
  }
  return parsed.data;
}

/** Validasi query string. */
export function validateQuery<T extends z.ZodTypeAny>(
  req: Request,
  schema: T
): z.infer<T> {
  const url = new URL(req.url);
  const obj = Object.fromEntries(url.searchParams.entries());
  const parsed = schema.safeParse(obj);
  if (!parsed.success) {
    throw new AppError("VALIDATION_ERROR", "Query tidak valid", {
      fields: zodFields(parsed.error),
    });
  }
  return parsed.data;
}

// ---------------------------------------------------------------------------
// Skema bersama
// ---------------------------------------------------------------------------

export const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(200).optional(),
});

export const idParam = z.string().min(1).max(64);
export const uuidParam = z
  .string()
  .uuid("harus UUID")
  .or(z.string().regex(/^[A-Za-z0-9_-]{10,64}$/, "id tidak valid"));

export const isoDate = z.string().datetime({ offset: true }).or(
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "format tanggal YYYY-MM-DD")
);

export const roleSchema = z.enum(["OWNER", "ADMIN", "KASIR", "MASTER"]);
export const paymentTypeSchema = z.enum(["TUNAI", "TEMPO"]);
export const paymentMethodSchema = z.enum(["TUNAI", "TRANSFER", "QRIS", "LAIN"]);

/** Waktu ISO longgar (dengan/tanpa offset) — dikonversi Date oleh service. */
export const isoDateTime = z
  .string()
  .min(1)
  .refine((v) => Number.isFinite(Date.parse(v)), "format waktu tidak valid (ISO 8601)");

export const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "format YYYY-MM-DD");

/** Tanggal lokal (bukan UTC) dalam format YYYY-MM-DD. */
function todayDateStr(): string {
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${today.getFullYear()}-${month}-${day}`;
}

/** Awal bulan berjalan dalam format YYYY-MM-DD. */
function monthStartDateStr(): string {
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  return `${today.getFullYear()}-${month}-01`;
}

// ---------------------------------------------------------------------------
// AUTH
// ---------------------------------------------------------------------------
export const loginSchema = z.object({
  username: z.string().min(1).max(50),
  password: z.string().min(1).max(200),
});

// ---------------------------------------------------------------------------
// UNITS / SUPPLIERS
// ---------------------------------------------------------------------------
export const unitCreateSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(1).max(50),
  factor: z.number().int().min(1),
});

export const supplierCreateSchema = z.object({
  name: z.string().min(1).max(120),
  phone: z.string().max(40).nullish(),
  address: z.string().max(255).nullish(),
  note: z.string().max(500).nullish(),
  isActive: z.boolean().optional(),
});

export const supplierUpdateSchema = supplierCreateSchema.partial();

// ---------------------------------------------------------------------------
// PRODUCTS
// ---------------------------------------------------------------------------
export const priceTierInputSchema = z.object({
  unitCode: z.string().min(1).max(20),
  minQty: z.number().int().min(1),
  priceAmount: z.number().int().min(0),
});

export const replacePricesSchema = z.object({
  priceTiers: z.array(priceTierInputSchema).min(1),
  reason: z.string().max(300).optional(),
});

export const productCreateSchema = z.object({
  sku: z.string().min(1).max(50),
  name: z.string().min(1).max(150),
  barcode: z.string().max(50).nullish(),
  description: z.string().max(500).nullish(),
  baseUnitCode: z.string().min(1).max(20),
  units: z
    .array(
      z.object({
        unitCode: z.string().min(1).max(20),
        factor: z.number().int().min(1),
        isDefault: z.boolean().optional(),
      })
    )
    .optional(),
  minStock: z.number().int().min(0).optional(),
  moqBase: z.number().int().min(1).optional(),
  costPrice: z.number().int().min(0).optional(), // hanya OWNER yang boleh mengirim
  supplierId: z.string().max(64).nullish(),
  priceTiers: z.array(priceTierInputSchema).optional(),
  isActive: z.boolean().optional(),
});

export const productUpdateSchema = z.object({
  name: z.string().min(1).max(150).optional(),
  barcode: z.string().max(50).nullish(),
  description: z.string().max(500).nullish(),
  minStock: z.number().int().min(0).optional(),
  moqBase: z.number().int().min(1).optional(),
  supplierId: z.string().max(64).nullish(),
  isActive: z.boolean().optional(),
  costPrice: z.number().int().min(0).optional(), // ⚠️ server tolak bila role ≠ OWNER
});

export const stockAdjustmentSchema = z.object({
  reason: z.string().min(1).max(300),
  adjustments: z
    .array(
      z.object({
        productId: z.string().min(1).max(64),
        qtyBase: z.number().int(),
      })
    )
    .min(1),
});

// ---------------------------------------------------------------------------
// CUSTOMERS
// ---------------------------------------------------------------------------
export const customerCreateSchema = z.object({
  code: z.string().min(1).max(30),
  name: z.string().min(1).max(120),
  phone: z.string().max(40).nullish(),
  address: z.string().max(255).nullish(),
  note: z.string().max(500).nullish(),
  limitPiutang: z.number().int().min(0).optional(),
  limitTempo: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});

export const customerUpdateSchema = customerCreateSchema.partial().omit({ code: true });

export const customerPricesSchema = z.object({
  prices: z
    .array(
      z.object({
        productId: z.string().min(1).max(64),
        unitCode: z.string().min(1).max(20),
        minQty: z.number().int().min(1).default(1),
        priceAmount: z.number().int().min(0),
        note: z.string().max(300).nullish(),
      })
    )
    .min(1),
  reason: z.string().max(300).optional(),
});

// ---------------------------------------------------------------------------
// SALES (§3.6 — dipakai juga payload sync §5.4)
// ---------------------------------------------------------------------------
export const saleItemInputSchema = z.object({
  productId: z.string().min(1).max(64),
  unitCode: z.string().min(1).max(20),
  qtyUnit: z.number().int().min(1),
  /** hanya untuk deteksi selisih (recomputed) — server tetap menghitung sendiri */
  qtyBase: z.number().int().min(1).optional(),
  discount: z.number().int().min(0).optional(),
});

export const initialPaymentSchema = z.object({
  method: paymentMethodSchema.default("TUNAI"),
  amount: z.number().int().min(0),
  id: z.string().max(64).optional(), // UUID client untuk idempotensi payment
});

export const saleCreateSchema = z.object({
  id: z.string().min(10).max(64), // UUID client — idempotency key (wajib)
  code: z.string().min(3).max(60),
  occurredAt: isoDateTime,
  customerId: z.string().max(64).nullish(),
  paymentType: paymentTypeSchema,
  globalDiscount: z.number().int().min(0).optional(),
  note: z.string().max(500).nullish(),
  items: z.array(saleItemInputSchema).min(1),
  initialPayment: initialPaymentSchema.nullish(),
  /** opsional — total preview dari client, untuk status `recomputed` saat sync */
  total: z.number().int().min(0).optional(),
});

export const voidSaleSchema = z.object({
  reason: z.string().min(1).max(300),
});

export const salePaymentSchema = z.object({
  id: z.string().min(10).max(64).optional(), // UUID client (idempoten)
  amount: z.number().int().min(1),
  method: paymentMethodSchema,
  occurredAt: isoDateTime.optional(),
  note: z.string().max(300).nullish(),
});

// ---------------------------------------------------------------------------
// PURCHASES (§3.5) — unitCost per SATUAN PEMBELIAN (keputusan (a))
// ---------------------------------------------------------------------------
export const purchaseItemSchema = z.object({
  productId: z.string().min(1).max(64),
  unitCode: z.string().min(1).max(20),
  qtyUnit: z.number().int().min(1),
  unitCost: z.number().int().min(0), // per unitCode yang dipesan
});

export const purchaseCreateSchema = z.object({
  supplierId: z.string().min(1).max(64),
  receivedAt: isoDateTime.optional(),
  note: z.string().max(500).nullish(),
  items: z.array(purchaseItemSchema).min(1),
});

// ---------------------------------------------------------------------------
// USERS / SETTINGS (OWNER)
// ---------------------------------------------------------------------------
export const userCreateSchema = z.object({
  username: z.string().min(3).max(50).regex(/^[a-zA-Z0-9_.-]+$/, "huruf/angka/._-"),
  name: z.string().min(1).max(100),
  role: roleSchema,
  password: z.string().min(8).max(200),
});

export const userUpdateSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  role: roleSchema.optional(),
  isActive: z.boolean().optional(),
});

export const resetPasswordSchema = z.object({
  password: z.string().min(8).max(200),
});

export const settingsPatchSchema = z.object({
  settings: z
    .array(
      z.object({
        key: z.enum(["store_name", "store_address", "receipt_header", "global_discount", "thermal_width"]),
        value: z.string().max(500),
      })
    )
    .min(1),
});

// ---------------------------------------------------------------------------
// MAINTENANCE
// ---------------------------------------------------------------------------
export const maintenanceToggleSchema = z
  .object({
    active: z.boolean(),
    reason: z.string().trim().min(1).max(300).optional(),
    detail: z.string().max(2000).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.active && (!val.reason || val.reason.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reason"],
        message: "Alasan wajib diisi saat mengaktifkan maintenance",
      });
    }
  });

// ---------------------------------------------------------------------------
// SYNC (§5.4)
// ---------------------------------------------------------------------------
export const syncItemSchema = z.object({
  localId: z.string().min(10).max(64),
  kind: z.enum(["sale", "payment"]),
  payload: z.unknown(),
});

export const syncBatchSchema = z.object({
  batchId: z.string().min(3).max(64),
  deviceId: z.string().max(64).optional(),
  items: z.array(syncItemSchema).max(100),
});

// ---------------------------------------------------------------------------
// QUERY
// ---------------------------------------------------------------------------
export const salesQuerySchema = pageQuerySchema.extend({
  from: dateStr.optional(),
  to: dateStr.optional(),
  cashierId: z.string().max(64).optional(),
  customerId: z.string().max(64).optional(),
  paymentType: paymentTypeSchema.optional(),
  status: z.enum(["COMPLETED", "VOIDED"]).optional(),
  scope: z.enum(["self", "all"]).optional(),
});

export const reportsSalesQuerySchema = z.object({
  period: z.enum(["daily", "monthly"]).default("daily"),
  from: dateStr,
  to: dateStr,
  groupBy: z.enum(["cashier", "customer", "product"]).default("cashier"),
  customerId: z.string().max(64).optional(),
  cashierId: z.string().max(64).optional(),
});

export const rangeQuerySchema = z.object({
  from: dateStr,
  to: dateStr,
});

export const profitQuerySchema = z.object({
  period: z.enum(["daily", "monthly", "total"]).default("total"),
  from: dateStr.default(monthStartDateStr),
  to: dateStr.default(todayDateStr),
});

export const auditQuerySchema = pageQuerySchema.extend({
  action: z.string().max(50).optional(),
  actorId: z.string().max(64).optional(),
  from: dateStr.optional(),
  to: dateStr.optional(),
});

export const syncStatusQuerySchema = z.object({
  batchId: z.string().min(3).max(64),
});

export const syncMasterQuerySchema = z.object({
  since: z.string().max(40).optional(),
});

export { z };

// ---------------------------------------------------------------------------
// ALIAS NAMA KONTRAK — skema di atas sudah dipakai service/route lain.
// Tambahan di bawah hanya menyediakan nama ringkas yang dipakai modul baru,
// tanpa menduplikasi definisi (sumber kebenaran tetap tetap di atas).
// ---------------------------------------------------------------------------

/** Satu baris item transaksi (sama dengan `saleItemInputSchema`). */
export const saleItemSchema = saleItemInputSchema;

/** Pembayaran (DP saat transaksi / penerimaan piutang). */
export const paymentSchema = salePaymentSchema;

/** Master pelanggan (create). */
export const customerSchema = customerCreateSchema;

/** Stok masuk dari supplier. */
export const purchaseSchema = purchaseCreateSchema;

/** Ganti seluruh tier harga produk (§3.3). */
export const priceTiersSchema = replacePricesSchema;

// ---------------------------------------------------------------------------
// QUERY tambahan (route batch berikutnya)
// ---------------------------------------------------------------------------
export const receivablesQuerySchema = pageQuerySchema.extend({
  customerId: z.string().max(64).optional(),
  status: z.enum(["open", "overdue"]).optional(),
  from: dateStr.optional(),
  to: dateStr.optional(),
});

export const purchasesQuerySchema = pageQuerySchema.extend({
  supplierId: z.string().max(64).optional(),
  status: z.enum(["DRAFT", "RECEIVED"]).optional(),
  from: dateStr.optional(),
  to: dateStr.optional(),
});

export const stockMovementsQuerySchema = pageQuerySchema.extend({
  productId: z.string().max(64).optional(),
  from: dateStr.optional(),
  to: dateStr.optional(),
});

/** Frontend memakai `search`, kontrak lama memakai `q` — dua-duanya diterima. */
export const productsQuerySchema = pageQuerySchema.extend({
  search: z.string().trim().max(200).optional(),
  includeInactive: z.enum(["true", "false"]).optional(),
});

/** GET /api/products/:id/prices?unitCode=&qty= */
export const priceLookupQuerySchema = z.object({
  unitCode: z.string().max(20).optional(),
  qty: z.coerce.number().int().min(1).optional(),
});

export const supplierQuerySchema = pageQuerySchema.extend({
  search: z.string().trim().max(200).optional(),
  includeInactive: z.enum(["true", "false"]).optional(),
});

/** GET /api/customers — `search` (frontend) atau `q` (kontrak lama). */
export const customersQuerySchema = pageQuerySchema.extend({
  search: z.string().trim().max(200).optional(),
  includeInactive: z.enum(["true", "false"]).optional(),
});

export const receivableSummaryQuerySchema = z.object({
  asOf: z.string().max(40).optional(),
});

export const paymentsQuerySchema = pageQuerySchema.extend({
  saleId: z.string().max(64).optional(),
  customerId: z.string().max(64).optional(),
});
