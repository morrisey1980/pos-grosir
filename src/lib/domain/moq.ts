// lib/domain/moq.ts — validasi minimum order qty (dalam satuan dasar).

export interface MoqResult {
  ok: boolean;
  message?: string;
  fields?: Record<string, string>;
}

/**
 * Validasi: qtyBase harus ≥ moqBase (MOQ dinyatakan dalam satuan dasar, §2).
 * Contoh: MIE moqBase 40 → beli 25 pcs → MOQ_VIOLATION.
 */
export function checkMoq(args: {
  qtyBase: number;
  moqBase: number;
  productName: string;
  baseUnitCode: string;
  /** index baris di payload items (untuk field error) */
  itemIndex?: number;
}): MoqResult {
  const { qtyBase, moqBase, productName, baseUnitCode, itemIndex } = args;
  if (moqBase <= 1) return { ok: true }; // tanpa MOQ berarti
  if (qtyBase >= moqBase) return { ok: true };
  const unit = baseUnitCode.toLowerCase();
  const fieldsKey = itemIndex === undefined ? "qtyBase" : `items[${itemIndex}].qtyBase`;
  return {
    ok: false,
    message: `Minimal pembelian ${productName}: ${moqBase} ${unit}`,
    fields: { [fieldsKey]: `minimal ${moqBase}` },
  };
}

/** Validasi qty masuk akal. */
export function checkPositiveQty(qtyBase: number, itemIndex?: number): MoqResult {
  if (qtyBase > 0) return { ok: true };
  const fieldsKey = itemIndex === undefined ? "qtyBase" : `items[${itemIndex}].qtyBase`;
  return {
    ok: false,
    message: "Kuantitas harus lebih dari 0",
    fields: { [fieldsKey]: "harus > 0" },
  };
}
