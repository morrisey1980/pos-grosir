// tests/domain/receivable.test.ts — piutang: sisa tagihan & overdue (ADR-10), tanpa DB.

import { describe, expect, it } from "vitest";
import {
  calcReceivable,
  dueDateFrom,
  isOverdue,
  toMs,
  validateReceipt,
} from "@/lib/domain/receivable";

const NOW = new Date("2026-11-29T12:00:00.000Z");
const DUE = new Date("2026-11-20T12:00:00.000Z"); // 9 hari sebelum NOW

describe("calcReceivable — pembayaran sebagian / penuh", () => {
  it("bayar sebagian → sisa tagihan berkurang", () => {
    expect(
      calcReceivable({ total: 500_000, paid: 200_000, dueDate: DUE, now: NOW })
    ).toEqual({
      total: 500_000,
      paid: 200_000,
      remaining: 300_000,
      isOverdue: true,
      daysOverdue: 9,
    });
  });

  it("bayar penuh → sisa 0 dan tidak overdue walaupun lewat jatuh tempo", () => {
    expect(
      calcReceivable({ total: 500_000, paid: 500_000, dueDate: DUE, now: NOW })
    ).toMatchObject({ remaining: 0, isOverdue: false, daysOverdue: 0 });
  });

  it("pembayaran lebih besar dari total → sisa tetap 0 (tidak negatif)", () => {
    expect(calcReceivable({ total: 100_000, paid: 150_000, now: NOW }).remaining).toBe(0);
  });

  it("belum jatuh tempo → tidak overdue", () => {
    const future = new Date(NOW.getTime() + 3 * 86_400_000);
    expect(
      calcReceivable({ total: 100_000, paid: 0, dueDate: future, now: NOW })
    ).toMatchObject({ remaining: 100_000, isOverdue: false, daysOverdue: 0 });
  });

  it("dueDate berupa string ISO diperlakukan sama dengan Date", () => {
    expect(
      calcReceivable({ total: 100_000, paid: 0, dueDate: DUE.toISOString(), now: NOW })
    ).toMatchObject({ isOverdue: true, daysOverdue: 9 });
    expect(toMs(DUE.toISOString())).toBe(DUE.getTime());
  });
});

describe("isOverdue", () => {
  it("tanpa sisa / tanpa dueDate → tidak overdue", () => {
    expect(isOverdue({ remaining: 0, dueDate: DUE, now: NOW })).toEqual({
      isOverdue: false,
      daysOverdue: 0,
    });
    expect(isOverdue({ remaining: 1, dueDate: null, now: NOW })).toEqual({
      isOverdue: false,
      daysOverdue: 0,
    });
  });

  it("tepat pada jatuh tempo belum overdue", () => {
    expect(isOverdue({ remaining: 1, dueDate: NOW, now: NOW }).isOverdue).toBe(false);
  });

  it("telat beberapa jam tetap dihitung minimal 1 hari", () => {
    const due = new Date(NOW.getTime() - 60 * 60 * 1000);
    expect(isOverdue({ remaining: 1, dueDate: due, now: NOW })).toEqual({
      isOverdue: true,
      daysOverdue: 1,
    });
  });
});

describe("validateReceipt", () => {
  const args = { total: 500_000, paid: 200_000, amount: 100_000, paymentType: "TEMPO" as const };

  it("pembayaran ≤ sisa → ok", () => {
    expect(validateReceipt(args)).toBe("ok");
    expect(validateReceipt({ ...args, amount: 300_000 })).toBe("ok");
  });

  it("pembayaran melebihi sisa → EXCEEDS", () => {
    expect(validateReceipt({ ...args, amount: 300_001 })).toBe("EXCEEDS");
  });

  it("sudah lunas → ZERO", () => {
    expect(validateReceipt({ ...args, paid: 500_000 })).toBe("ZERO");
  });

  it("sale TUNAI bukan piutang → NOT_TEMPO", () => {
    expect(validateReceipt({ ...args, paymentType: "TUNAI" })).toBe("NOT_TEMPO");
  });
});

describe("dueDateFrom", () => {
  it("limitTempo hari sejak occurredAt", () => {
    const occurredAt = new Date("2026-11-01T00:00:00.000Z");
    const due = dueDateFrom(occurredAt, 30);
    expect(due).not.toBeNull();
    // setDate() memakai timezone lokal caller → toleransi 1 jam untuk DST.
    expect(Math.abs(due!.getTime() - occurredAt.getTime() - 30 * 86_400_000)).toBeLessThan(3_600_000);
  });

  it("limitTempo 0 / negatif → tanpa jatuh tempo", () => {
    expect(dueDateFrom(NOW, 0)).toBeNull();
    expect(dueDateFrom(NOW, -1)).toBeNull();
  });
});
