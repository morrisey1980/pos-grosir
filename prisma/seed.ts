// prisma/seed.ts — seed data sesuai ARCHITECTURE.md §7. Idempoten (upsert by key).
// Jalankan: npm run seed

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

/* ---------------------------------------------------------------------------
 * Muat .env bila belum ada di process.env (agar `tsx prisma/seed.ts` jalan
 * tanpa CLI Prisma). Env yang sudah di-set (mis. DB test) tetap menang.
 * ------------------------------------------------------------------------- */
function loadEnvIfMissing(): void {
  const envPath = resolve(__dirname, "../.env");
  if (process.env.DATABASE_URL && process.env.SEED_OWNER_PASSWORD) return;
  if (!existsSync(envPath)) return;
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/);
    if (!m) continue;
    const [, key, value] = m;
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
loadEnvIfMissing();

const db = new PrismaClient();

// ---------------------------------------------------------------------------
// §7.1 Pengguna
// ---------------------------------------------------------------------------
const OWNER_PASSWORD = process.env.SEED_OWNER_PASSWORD;
if (!OWNER_PASSWORD) {
  console.error("[seed] SEED_OWNER_PASSWORD wajib di-set (tidak ada fallback password).");
  process.exit(1);
}

const USERS = [
  { username: "owner", name: "Pak Budi", role: "OWNER", password: OWNER_PASSWORD },
  { username: "admin", name: "Andi", role: "ADMIN", password: "Admin123!" },
  { username: "kasir1", name: "Siti", role: "KASIR", password: "Kasir123!" },
] as const;

// ---------------------------------------------------------------------------
// §7.2 Satuan
// ---------------------------------------------------------------------------
const UNITS = [
  { code: "PCS", name: "Pcs", factor: 1 },
  { code: "LUSIN", name: "Lusin", factor: 12 },
  { code: "BOX", name: "Box", factor: 24 },
  { code: "KARTON", name: "Karton", factor: 100 },
  { code: "DUS", name: "Dus", factor: 40 },
  { code: "KG", name: "Kilogram", factor: 1000 },
] as const;

// ---------------------------------------------------------------------------
// §7.3–7.5 Produk, pelanggan, supplier, pengaturan
// ---------------------------------------------------------------------------
interface SeedUnitRef {
  code: string;
  factor: number;
  isDefault?: boolean;
}
interface SeedTier {
  code: string;
  minQty: number;
  priceAmount: number;
}
interface SeedProduct {
  sku: string;
  name: string;
  barcode: string;
  units: SeedUnitRef[]; // satuan tambahan (base unit implicit = PCS)
  tiers: SeedTier[];
  costPrice: number;
  minStock: number;
  moqBase?: number;
  supplier: string;
  initialStock?: number; // stok lewat StockMovement INITIAL (selain Purchase seed)
}

const PRODUCTS: SeedProduct[] = [
  {
    sku: "MIE-001",
    name: "Indomie Goreng",
    barcode: "8992387001",
    units: [
      { code: "LUSIN", factor: 12 },
      { code: "KARTON", factor: 40, isDefault: true },
    ],
    tiers: [
      { code: "PCS", minQty: 1, priceAmount: 10000 },
      { code: "LUSIN", minQty: 1, priceAmount: 110000 },
      { code: "KARTON", minQty: 1, priceAmount: 380000 },
    ],
    costPrice: 7500,
    minStock: 100,
    supplier: "PT Sumber Pangan",
    // stok awal datang dari Purchase SM-20261128-001 (400 pcs)
  },
  {
    sku: "MNY-002",
    name: "Minyak Goreng 2L",
    barcode: "8992387002",
    units: [{ code: "KARTON", factor: 6, isDefault: true }],
    tiers: [
      { code: "PCS", minQty: 1, priceAmount: 33000 },
      { code: "KARTON", minQty: 1, priceAmount: 190000 },
    ],
    costPrice: 28000,
    minStock: 50,
    supplier: "CV Toserba Distribusi",
    initialStock: 60,
  },
  {
    sku: "GUL-003",
    name: "Gula Pasir 1kg",
    barcode: "8992387003",
    units: [{ code: "KARTON", factor: 10, isDefault: true }],
    tiers: [
      { code: "PCS", minQty: 1, priceAmount: 17500 },
      { code: "KARTON", minQty: 1, priceAmount: 165000 },
    ],
    costPrice: 15000,
    minStock: 60,
    supplier: "PT Sumber Pangan",
    initialStock: 50, // < minStock → contoh peringatan stok minimum
  },
  {
    sku: "BRK-004",
    name: "Beras Premium 5kg",
    barcode: "8992387004",
    units: [{ code: "KARTON", factor: 4, isDefault: true }],
    tiers: [
      { code: "PCS", minQty: 1, priceAmount: 72000 },
      { code: "KARTON", minQty: 1, priceAmount: 275000 },
    ],
    costPrice: 64000,
    minStock: 30,
    supplier: "CV Toserba Distribusi",
    initialStock: 40,
  },
  {
    sku: "TEH-005",
    name: "Teh Celup 25s",
    barcode: "8992387005",
    units: [
      { code: "LUSIN", factor: 12 },
      { code: "KARTON", factor: 48, isDefault: true },
    ],
    tiers: [
      { code: "PCS", minQty: 1, priceAmount: 12000 },
      { code: "LUSIN", minQty: 1, priceAmount: 135000 },
      { code: "KARTON", minQty: 1, priceAmount: 520000 },
    ],
    costPrice: 9500,
    minStock: 80,
    supplier: "PT Sumber Pangan",
    initialStock: 70, // < minStock → contoh peringatan stok minimum
  },
];

const SUPPLIERS = [
  { name: "PT Sumber Pangan", phone: "021-555-0101", address: "Jl. Pangan Raya 1, Jakarta" },
  { name: "CV Toserba Distribusi", phone: "021-555-0102", address: "Jl. Distribusi 8, Bekasi" },
];

const CUSTOMERS = [
  {
    code: "CUST-001",
    name: "Toko Berkah",
    phone: "0812000001",
    address: "Jl. Merdeka 10, Jakarta",
    limitPiutang: 5_000_000,
    limitTempo: 30,
    prices: [{ sku: "MIE-001", code: "KARTON", minQty: 1, priceAmount: 360000 }],
  },
  {
    code: "CUST-002",
    name: "Warung Maju",
    phone: "0812000002",
    address: "Jl. Kenanga 3, Tangerang",
    limitPiutang: 2_000_000,
    limitTempo: 14,
    prices: [{ sku: "MNY-002", code: "KARTON", minQty: 1, priceAmount: 185000 }],
  },
  {
    code: "CUST-003",
    name: "Grosir Jaya",
    phone: "0812000003",
    address: "Jl. Anggrek 7, Depok",
    limitPiutang: 0, // tunai saja
    limitTempo: 0,
    prices: [],
  },
];

const SETTINGS: Record<string, string> = {
  store_name: "Toko Grosir Sejahtera",
  store_address: "Jl. Raya Grosir No. 1, Jakarta",
  receipt_header: "Terima kasih sudah berbelanja",
  global_discount: "0",
  thermal_width: "80",
};

const PURCHASE_DEMO = {
  code: "SM-20261128-001",
  supplier: "PT Sumber Pangan",
  sku: "MIE-001",
  unitCode: "KARTON",
  qtyUnit: 10,
  unitCostPerUnit: 375000, // per KARTON (lihat keputusan (a): API unitCost per satuan pembelian)
  receivedAt: new Date("2026-11-28T09:00:00+07:00"),
  note: "Kirim pertama (seed)",
};

// ---------------------------------------------------------------------------
// Proses
// ---------------------------------------------------------------------------
async function main(): Promise<void> {
  console.log("[seed] mulai…");

  // 1. Pengguna (§7.1)
  for (const u of USERS) {
    await db.user.upsert({
      where: { username: u.username },
      update: { name: u.name, role: u.role },
      create: {
        username: u.username,
        name: u.name,
        role: u.role,
        passwordHash: await bcrypt.hash(u.password, 10),
        isActive: true,
        mustChangePassword: true, // §7: dipaksa ganti saat login pertama (flag untuk UI)
      },
    });
  }
  const owner = await db.user.findUniqueOrThrow({ where: { username: "owner" } });

  // 2. Satuan (§7.2)
  const unitByCode = new Map<string, { id: string; factor: number }>();
  for (const u of UNITS) {
    const row = await db.unit.upsert({
      where: { code: u.code },
      update: { name: u.name, factor: u.factor, isActive: true },
      create: { code: u.code, name: u.name, factor: u.factor },
    });
    unitByCode.set(u.code, { id: row.id, factor: row.factor });
  }
  const pcsId = unitByCode.get("PCS")!.id;

  // 3. Supplier
  const supplierByName = new Map<string, string>();
  for (const s of SUPPLIERS) {
    const existing = await db.supplier.findFirst({ where: { name: s.name } });
    const row = existing
      ? await db.supplier.update({ where: { id: existing.id }, data: { ...s, isActive: true } })
      : await db.supplier.create({ data: s });
    supplierByName.set(s.name, row.id);
  }

  // 4. Produk + satuan + tier (§7.3)
  const productBySku = new Map<string, string>();
  productBySkuRef = productBySku;
  for (const p of PRODUCTS) {
    const supplierId = supplierByName.get(p.supplier) ?? null;
    const product = await db.product.upsert({
      where: { sku: p.sku },
      update: {
        name: p.name,
        barcode: p.barcode,
        baseUnitId: pcsId,
        minStock: p.minStock,
        moqBase: p.moqBase ?? 1,
        costPrice: p.costPrice,
        supplierId,
        isActive: true,
      },
      create: {
        sku: p.sku,
        name: p.name,
        barcode: p.barcode,
        baseUnitId: pcsId,
        minStock: p.minStock,
        moqBase: p.moqBase ?? 1,
        costPrice: p.costPrice,
        supplierId,
        stockBase: 0,
        isActive: true,
      },
    });
    productBySku.set(p.sku, product.id);

    // ProductUnit: base unit (PCS, factor 1) + satuan tambahan
    const allUnits: SeedUnitRef[] = [{ code: "PCS", factor: 1 }, ...p.units];
    for (const u of allUnits) {
      const unit = unitByCode.get(u.code)!;
      await db.productUnit.upsert({
        where: { productId_unitId: { productId: product.id, unitId: unit.id } },
        update: { factor: u.factor, isDefault: u.isDefault ?? false },
        create: {
          productId: product.id,
          unitId: unit.id,
          factor: u.factor,
          isDefault: u.isDefault ?? false,
        },
      });
    }

    // Tier harga — minQtyBase = minQty × ProductUnit.factor (faktor per produk, ADR-4)
    for (const t of p.tiers) {
      const unit = unitByCode.get(t.code)!;
      const pu = allUnits.find((u) => u.code === t.code)!;
      const minQtyBase = t.minQty * pu.factor;
      await db.productPriceTier.upsert({
        where: {
          productId_unitId_minQty: {
            productId: product.id,
            unitId: unit.id,
            minQty: t.minQty,
          },
        },
        update: { minQtyBase, priceAmount: t.priceAmount, isActive: true },
        create: {
          productId: product.id,
          unitId: unit.id,
          minQty: t.minQty,
          minQtyBase,
          priceAmount: t.priceAmount,
        },
      });
    }
  }

  // 5. Pelanggan + harga khusus (§7.4)
  for (const c of CUSTOMERS) {
    const customer = await db.customer.upsert({
      where: { code: c.code },
      update: {
        name: c.name,
        phone: c.phone,
        address: c.address,
        limitPiutang: c.limitPiutang,
        limitTempo: c.limitTempo,
        isActive: true,
      },
      create: {
        code: c.code,
        name: c.name,
        phone: c.phone,
        address: c.address,
        limitPiutang: c.limitPiutang,
        limitTempo: c.limitTempo,
      },
    });
    for (const cp of c.prices) {
      const productId = productBySku.get(cp.sku)!;
      const unit = unitByCode.get(cp.code)!;
      const pu = PRODUCTS.find((p) => p.sku === cp.sku)!.units.find((u) => u.code === cp.code)!;
      const minQtyBase = cp.minQty * pu.factor;
      await db.customerPrice.upsert({
        where: {
          customerId_productId_unitId_minQty: {
            customerId: customer.id,
            productId,
            unitId: unit.id,
            minQty: cp.minQty,
          },
        },
        update: { priceAmount: cp.priceAmount, minQtyBase },
        create: {
          customerId: customer.id,
          productId,
          unitId: unit.id,
          minQty: cp.minQty,
          minQtyBase,
          priceAmount: cp.priceAmount,
          note: "Harga member (seed)",
        },
      });
    }
  }

  // 6. Pengaturan (§7.5)
  for (const [key, value] of Object.entries(SETTINGS)) {
    await db.setting.upsert({
      where: { key },
      update: { value },
      create: { key, value, updatedBy: owner.id },
    });
  }

  // 7. Purchase seed → stok MIE-001 + StockMovement PURCHASE (§7.5)
  const mieId = productBySku.get("MIE-001")!;
  const kartonId = unitByCode.get("KARTON")!.id;
  const puKartonMie = PRODUCTS.find((p) => p.sku === "MIE-001")!.units.find(
    (u) => u.code === "KARTON"
  )!.factor; // 40
  const existingPurchase = await db.purchase.findUnique({ where: { code: PURCHASE_DEMO.code } });
  if (!existingPurchase) {
    const unitCostBase = Math.round(PURCHASE_DEMO.unitCostPerUnit / puKartonMie); // 9375/pcs
    const qtyBase = PURCHASE_DEMO.qtyUnit * puKartonMie; // 400
    const total = qtyBase * unitCostBase; // 3.750.000
    const current = await db.product.findUniqueOrThrow({ where: { id: mieId } });
    const balanceAfter = current.stockBase + qtyBase;

    await db.purchase.create({
      data: {
        code: PURCHASE_DEMO.code,
        supplierId: supplierByName.get(PURCHASE_DEMO.supplier)!,
        status: "RECEIVED",
        totalCost: total,
        userId: owner.id,
        receivedAt: PURCHASE_DEMO.receivedAt,
        note: PURCHASE_DEMO.note,
        items: {
          create: {
            productId: mieId,
            unitId: kartonId,
            qtyUnit: PURCHASE_DEMO.qtyUnit,
            unitFactor: puKartonMie,
            qtyBase,
            unitCost: unitCostBase,
            total,
          },
        },
      },
    });
    await db.product.update({
      where: { id: mieId },
      data: { stockBase: balanceAfter, lastCostPrice: unitCostBase },
    });
    await db.stockMovement.create({
      data: {
        productId: mieId,
        type: "PURCHASE",
        qtyDelta: qtyBase,
        balanceAfter,
        unitId: kartonId,
        refType: "Purchase",
        note: PURCHASE_DEMO.code,
        userId: owner.id,
        createdAt: PURCHASE_DEMO.receivedAt,
      },
    });
    console.log(`[seed] purchase ${PURCHASE_DEMO.code}: +${qtyBase} pcs MIE-001`);
  }

  // 8. Stok awal produk lain (INITIAL) agar kartu stok punya baris awal
  for (const p of PRODUCTS) {
    if (!p.initialStock) continue;
    const productId = productBySku.get(p.sku)!;
    const current = await db.product.findUniqueOrThrow({ where: { id: productId } });
    if (current.stockBase > 0) continue; // idempoten
    await db.product.update({
      where: { id: productId },
      data: { stockBase: p.initialStock },
    });
    await db.stockMovement.create({
      data: {
        productId,
        type: "INITIAL",
        qtyDelta: p.initialStock,
        balanceAfter: p.initialStock,
        note: "Stok awal (seed)",
        userId: owner.id,
      },
    });
  }

  // 9. (opsional) contoh penjualan bila SEED_DEMO=1 — §7: tidak ada transaksi fake di seed normal
  if (process.env.SEED_DEMO === "1") {
    await seedDemoSale();
  }

  console.log("[seed] selesai ✓");
  console.log("[seed] akun demo siap (password tidak dicetak)");
}

// referensi map sku→id (diisi saat main() berjalan)
let productBySkuRef: Map<string, string> | null = null;

async function seedDemoSale(): Promise<void> {
  const kasir = await db.user.findUnique({ where: { username: "kasir1" } });
  if (!kasir) return;
  const saleId = "00000000-0000-4000-8000-000000000001";
  const exists = await db.sale.findUnique({ where: { id: saleId } });
  if (exists) return;

  const mieId = productBySkuRef!.get("MIE-001")!;
  const product = await db.product.findUniqueOrThrow({
    where: { id: mieId },
    include: { priceTiers: true },
  });
  const kartonTier = product.priceTiers.find((t) => t.minQtyBase === 40)!;
  const qtyBase = 40;
  const total = kartonTier.priceAmount;
  const occurredAt = new Date();

  await db.sale.create({
    data: {
      id: saleId,
      code: "TRX-DEMO-00000001",
      customerId: null,
      customerName: null,
      createdBy: kasir.id,
      paymentType: "TUNAI",
      status: "COMPLETED",
      source: "ONLINE",
      subtotal: total,
      total,
      paidAmount: total,
      occurredAt,
      items: {
        create: {
          productId: mieId,
          productName: product.name,
          sku: product.sku,
          unitId: kartonTier.unitId,
          unitCode: "KARTON",
          qtyBase,
          qtyUnit: 1,
          unitFactor: 40,
          tierUnitId: kartonTier.unitId,
          unitPrice: Math.round(kartonTier.priceAmount / 40),
          priceAmount: kartonTier.priceAmount,
          total,
          costPrice: product.costPrice,
        },
      },
      payments: {
        create: {
          id: "00000000-0000-4000-8000-000000000002",
          amount: total,
          method: "TUNAI",
          kind: "SALE",
          occurredAt,
          userId: kasir.id,
        },
      },
    },
  });
  await db.product.update({ where: { id: mieId }, data: { stockBase: { decrement: qtyBase } } });
  const after = await db.product.findUniqueOrThrow({ where: { id: mieId } });
  await db.stockMovement.create({
    data: {
      productId: mieId,
      type: "SALE",
      qtyDelta: -qtyBase,
      balanceAfter: after.stockBase,
      refType: "Sale",
      refId: saleId,
      userId: kasir.id,
    },
  });
  console.log("[seed] demo sale dibuat (SEED_DEMO=1)");
}

main()
  .then(async () => {
    await db.$disconnect();
  })
  .catch(async (e) => {
    console.error("[seed] gagal:", e);
    await db.$disconnect();
    process.exit(1);
  });
