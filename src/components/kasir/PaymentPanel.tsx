"use client";

// Helper pembayaran bersama. UI pembayaran sekarang ada di PaymentModal.tsx.

import { formatRupiah } from "@/components/ui/format";
import type { CustomerDto } from "@/types/api";

export type PaymentType = "TUNAI" | "TEMPO";
export type PaymentMethod = "TUNAI" | "QRIS" | "TRANSFER" | "LAIN";

export function creditAvailableOf(customer: CustomerDto): number {
  if (typeof customer.creditAvailable === "number") return Math.max(0, customer.creditAvailable);
  return Math.max(0, customer.limitPiutang - (customer.outstanding ?? 0));
}

/** Validasi murni untuk ringkasan pembayaran. */
export function paymentIssues(args: {
  paymentType: PaymentType;
  customer: CustomerDto | null;
  total: number;
  paidAmount: number;
}): string[] {
  const issues: string[] = [];
  if (args.total <= 0) issues.push("Keranjang masih kosong.");
  const paid = Math.max(0, args.paidAmount);

  if (args.paymentType === "TEMPO") {
    if (!args.customer) {
      issues.push("Transaksi TEMPO wajib memilih pelanggan.");
    } else {
      const available = creditAvailableOf(args.customer);
      const debt = Math.max(0, args.total - paid);
      if (args.customer.limitPiutang <= 0 || args.customer.limitTempo <= 0) {
        issues.push(`${args.customer.name} belum memiliki plafon/tempo piutang.`);
      } else if (debt > available) {
        issues.push(
          `Sisa limit ${args.customer.name} ${formatRupiah(available)} < ${formatRupiah(debt)}.`
        );
      }
    }
  } else if (paid > 0 && paid < args.total) {
    issues.push(`Nominal bayar kurang ${formatRupiah(args.total - paid)}.`);
  }

  return issues;
}
