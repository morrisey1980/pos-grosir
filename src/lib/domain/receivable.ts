// lib/domain/receivable.ts — kalkulasi piutang dari Sale + Payment (ADR-10, tanpa tabel Receivable).

export interface ReceivableCalcInput {
  total: number; // Sale.total
  /** Σ Payment.amount untuk sale ini (termasuk pembayaran awal kind=SALE) */
  paid: number;
  dueDate?: Date | string | null;
  now?: Date;
}

export interface ReceivableCalc {
  total: number;
  paid: number;
  remaining: number;
  isOverdue: boolean;
  daysOverdue: number;
}

export const toMs = (d: Date | string): number =>
  d instanceof Date ? d.getTime() : new Date(d).getTime();

/** Sisa tagihan; tidak pernah negatif. */
export function calcReceivable(input: ReceivableCalcInput): ReceivableCalc {
  const { total, paid, dueDate, now = new Date() } = input;
  const remaining = Math.max(0, total - paid);
  const overdue = isOverdue({ remaining, dueDate, now });
  return {
    total,
    paid,
    remaining,
    isOverdue: overdue.isOverdue,
    daysOverdue: overdue.daysOverdue,
  };
}

export function isOverdue(args: {
  remaining: number;
  dueDate?: Date | string | null;
  now?: Date;
}): { isOverdue: boolean; daysOverdue: number } {
  const { remaining, dueDate, now = new Date() } = args;
  if (remaining <= 0 || !dueDate) return { isOverdue: false, daysOverdue: 0 };
  const due = toMs(dueDate);
  if (now.getTime() <= due) return { isOverdue: false, daysOverdue: 0 };
  const days = Math.floor((now.getTime() - due) / 86_400_000);
  return { isOverdue: true, daysOverdue: Math.max(1, days) };
}

/**
 * Validasi pembayaran piutang.
 * @returns 'ok' | 'EXCEEDS' (melebihi sisa) | 'ZERO' (sale lunas/tunai)
 */
export function validateReceipt(args: {
  total: number;
  paid: number;
  amount: number;
  paymentType: "TUNAI" | "TEMPO";
}): "ok" | "EXCEEDS" | "NOT_TEMPO" | "ZERO" {
  const { total, paid, amount, paymentType } = args;
  if (paymentType !== "TEMPO") return "NOT_TEMPO";
  const remaining = Math.max(0, total - paid);
  if (remaining <= 0) return "ZERO";
  if (amount > remaining) return "EXCEEDS";
  return "ok";
}

/** Batas tempo → jatuh tempo. */
export function dueDateFrom(occurredAt: Date, limitTempoDays: number): Date | null {
  if (limitTempoDays <= 0) return null;
  const d = new Date(occurredAt.getTime());
  d.setDate(d.getDate() + limitTempoDays);
  return d;
}
