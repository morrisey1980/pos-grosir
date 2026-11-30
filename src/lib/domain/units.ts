// lib/domain/units.ts — konversi satuan. ADR-4: skala global + faktor per produk.

export interface UnitInfo {
  code: string;
  name?: string;
}

export interface ProductUnitInfo {
  unitId: string;
  unitCode: string;
  factor: number; // qty satuan ini × factor = qty base
  isDefault?: boolean;
}

/**
 * Faktor konversi → satuan dasar untuk sebuah satuan pada produk tertentu.
 * Faktor per produk (ProductUnit) menang; satuan dasar selalu factor 1.
 */
export function factorFor(
  productUnits: ProductUnitInfo[],
  baseUnitId: string,
  unitId: string
): number {
  if (unitId === baseUnitId) return 1;
  const found = productUnits.find((pu) => pu.unitId === unitId);
  if (!found) throw new Error(`Unit ${unitId} bukan satuan produk ini`);
  if (found.factor < 1) throw new Error("Faktor konversi wajib ≥ 1");
  return found.factor;
}

export function factorForCode(
  productUnits: ProductUnitInfo[],
  baseUnitId: string,
  unitCode: string
): number {
  const code = unitCode.toUpperCase();
  const found = productUnits.find((pu) => pu.unitCode.toUpperCase() === code);
  if (found) {
    if (found.factor < 1) throw new Error("Faktor konversi wajib ≥ 1");
    return found.factor;
  }
  // satuan dasar disebut eksplisit (mis. "PCS") walaupun tak ada baris ProductUnit
  const base = productUnits.find((pu) => pu.unitId === baseUnitId);
  if (base && base.unitCode.toUpperCase() === code) return 1;
  throw new Error(`Unit ${unitCode} bukan satuan produk ini`);
}

/** qty dalam satuan → qty dalam satuan dasar. */
export const toBaseQty = (qtyUnit: number, factor: number): number => qtyUnit * factor;

/** qty dalam satuan dasar → qty dalam satuan tertentu (dibulatkan ke bawah). */
export const fromBaseQty = (qtyBase: number, factor: number): number =>
  Math.floor(qtyBase / factor);

/** Cari satuan default produk (untuk input scan). */
export function defaultUnit(
  productUnits: ProductUnitInfo[],
  baseUnitId: string
): ProductUnitInfo {
  const dflt = productUnits.find((pu) => pu.isDefault);
  if (dflt) return dflt;
  const base = productUnits.find((pu) => pu.unitId === baseUnitId);
  return (
    base ?? { unitId: baseUnitId, unitCode: "", factor: 1, isDefault: true }
  );
}
