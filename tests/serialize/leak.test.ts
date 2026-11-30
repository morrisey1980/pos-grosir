// tests/serialize/leak.test.ts — proyeksi per role (ADR-6 / §3.3–§3.6).
// Field biaya/harga modal TIDAK BOLEH muncul (walau bernilai 0) untuk ADMIN & KASIR.

import { describe, expect, it } from "vitest";
import type { Role } from "@/lib/permissions";
import { toProductDto, type ProductRow } from "@/lib/serialize/product";
import { toSaleDetailDto, type SaleItemRow } from "@/lib/serialize/sale";
import { toPurchaseDto, type PurchaseItemRow } from "@/lib/serialize/purchase";
import {
  productSelect,
  purchaseItemBaseSelect,
  saleItemSelect,
} from "@/lib/serialize/select";

const FORBIDDEN = [
  "costPrice",
  "lastCostPrice",
  "unitCost",
  "totalCost",
  "profit",
  "margin",
  "grossProfit",
] as const;

/** Telusuri semua key secara rekursif pada bentuk JSON yang benar-benar dikirim. */
function keysOf(value: unknown): Set<string> {
  const keys = new Set<string>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) {
      v.forEach(walk);
      return;
    }
    if (!v || typeof v !== "object") return;
    for (const [key, child] of Object.entries(v)) {
      keys.add(key);
      walk(child);
    }
  };
  walk(JSON.parse(JSON.stringify(value)));
  return keys;
}

function expectNoLeak(dto: unknown): void {
  const keys = keysOf(dto);
  for (const field of FORBIDDEN) {
    expect(keys.has(field), `${field} bocor ke role non-owner`).toBe(false);
  }
}

const productRow: ProductRow = {
  id: "prod-1",
  sku: "MIE-001",
  name: "Indomie Goreng",
  barcode: "8992387001",
  description: null,
  baseUnitId: "u-pcs",
  stockBase: 400,
  minStock: 100,
  moqBase: 1,
  isActive: true,
  createdAt: new Date("2026-11-01T00:00:00.000Z"),
  updatedAt: new Date("2026-11-28T00:00:00.000Z"),
  baseUnit: { id: "u-pcs", code: "PCS", name: "Pcs", factor: 1 },
  units: [
    { unit: { id: "u-lusin", code: "LUSIN", name: "Lusin" }, factor: 12, isDefault: false },
    { unit: { id: "u-karton", code: "KARTON", name: "Karton" }, factor: 40, isDefault: true },
  ],
  priceTiers: [
    { id: "tier-1", unitId: "u-pcs", minQty: 1, minQtyBase: 1, priceAmount: 10_000, priority: 0 },
    { id: "tier-2", unitId: "u-lusin", minQty: 1, minQtyBase: 12, priceAmount: 110_000, priority: 0 },
  ],
  supplierId: "sup-1",
  supplier: { id: "sup-1", name: "PT Sumber Pangan" },
  costPrice: 7_500,
  lastCostPrice: 9_375,
};

const saleItems: SaleItemRow[] = [
  {
    id: "item-1",
    productId: "prod-1",
    productName: "Indomie Goreng",
    sku: "MIE-001",
    unitId: "u-lusin",
    unitCode: "LUSIN",
    qtyBase: 12,
    qtyUnit: 1,
    unitFactor: 12,
    tierUnitId: "u-lusin",
    unitPrice: 9_167,
    priceAmount: 110_000,
    discount: 0,
    total: 110_000,
    costPrice: 7_500,
  },
];

const sale = {
  id: "00000000-0000-4000-8000-000000000001",
  code: "TRX-TEST-0001",
  customerId: null,
  customerName: null,
  paymentType: "TUNAI",
  status: "COMPLETED",
  source: "ONLINE",
  subtotal: 110_000,
  lineDiscount: 0,
  globalDiscount: 0,
  total: 110_000,
  paidAmount: 110_000,
  change: 0,
  occurredAt: new Date("2026-11-29T01:00:00.000Z"),
  receivedAt: new Date("2026-11-29T01:00:01.000Z"),
  dueDate: null,
  createdBy: "user-kasir",
  printCount: 1,
  note: null,
};

const purchaseItems: PurchaseItemRow[] = [
  {
    id: "pitem-1",
    productId: "prod-1",
    product: { id: "prod-1", sku: "MIE-001", name: "Indomie Goreng" },
    unitId: "u-karton",
    unit: { code: "KARTON", name: "Karton" },
    qtyUnit: 10,
    unitFactor: 40,
    qtyBase: 400,
    unitCost: 9_375,
    total: 3_750_000,
  },
];

const purchase = {
  id: "purchase-1",
  code: "SM-TEST-0001",
  supplierId: "sup-1",
  supplier: { id: "sup-1", name: "PT Sumber Pangan" },
  status: "RECEIVED",
  totalCost: 3_750_000,
  receivedAt: new Date("2026-11-28T02:00:00.000Z"),
  note: null,
  userId: "user-owner",
};

describe.each(["ADMIN", "KASIR"] as Role[])("serializer untuk %s — tanpa field rahasia", (role) => {
  it("toProductDto tidak mengandung costPrice/lastCostPrice/supplier", () => {
    const dto = toProductDto(productRow, role);
    expectNoLeak(dto);
    // Data publik tetap lengkap.
    expect(dto).toMatchObject({ sku: "MIE-001", stockBase: 400 });
    expect(dto.priceTiers[0]!.priceAmount).toBe(10_000);
  });

  it("toSaleDetailDto tidak mengandung costPrice/profit (items maupun header)", () => {
    const dto = toSaleDetailDto({ sale, items: saleItems, paid: 110_000, role });
    expectNoLeak(dto);
    expect(dto.items[0]).toMatchObject({ qtyBase: 12, priceAmount: 110_000, total: 110_000 });
  });

  it("toPurchaseDto tidak mengandung unitCost/totalCost", () => {
    const dto = toPurchaseDto({ p: purchase, items: purchaseItems, role });
    expectNoLeak(dto);
    expect(dto.totalCostHidden).toBe(true);
    expect(dto.items[0]).toMatchObject({ qtyBase: 400, qtyUnit: 10 });
  });

  it("select Prisma juga tidak menarik kolom rahasia", () => {
    expect("costPrice" in productSelect(role)).toBe(false);
    expect("lastCostPrice" in productSelect(role)).toBe(false);
    expect("costPrice" in saleItemSelect(role)).toBe(false);
    expect("unitCost" in purchaseItemBaseSelect).toBe(false);
    expect("total" in purchaseItemBaseSelect).toBe(false);
  });
});

describe("serializer untuk OWNER — field biaya diizinkan", () => {
  it("toProductDto menyertakan costPrice & lastCostPrice", () => {
    const dto = toProductDto(productRow, "OWNER");
    expect(dto.costPrice).toBe(7_500);
    expect(dto.lastCostPrice).toBe(9_375);
  });

  it("toSaleDetailDto menyertakan costPrice/profit per item & total", () => {
    const dto = toSaleDetailDto({ sale, items: saleItems, paid: 110_000, role: "OWNER" });
    expect(dto.items[0]).toMatchObject({ costPrice: 7_500, profit: 110_000 - 7_500 * 12 });
    expect(dto.profit).toBe(110_000 - 7_500 * 12);
  });

  it("toPurchaseDto menyertakan unitCost, total per item & totalCost", () => {
    const dto = toPurchaseDto({ p: purchase, items: purchaseItems, role: "OWNER" });
    expect(dto.totalCost).toBe(3_750_000);
    expect(dto.totalCostHidden).toBeUndefined();
    expect(dto.items[0]).toMatchObject({ unitCost: 9_375, total: 3_750_000 });
  });

  it("select Prisma OWNER menarik kolom rahasia", () => {
    expect("costPrice" in productSelect("OWNER")).toBe(true);
    expect("lastCostPrice" in productSelect("OWNER")).toBe(true);
    expect("costPrice" in saleItemSelect("OWNER")).toBe(true);
  });
});
