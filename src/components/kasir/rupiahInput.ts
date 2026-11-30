// Format angka untuk input rupiah di kasir: tampil dengan pemisah ribuan,
// tetapi state/API tetap menyimpan angka murni.

import { formatNumber } from "@/components/ui/format";

/** "1000000" / 1000000 → "1.000.000". Karakter non-angka dibuang. */
export function parseAngkaInput(value: string | number): number {
  const digits = String(value ?? "")
    .replace(/[^\d]/g, "")
    .slice(0, 15);
  const parsed = Number(digits || "0");
  return Number.isFinite(parsed) ? parsed : 0;
}

/** 1000000 → "1.000.000"; cocok dipakai sebagai value input text. */
export function formatAngkaInput(value: string | number): string {
  return formatNumber(parseAngkaInput(value));
}
