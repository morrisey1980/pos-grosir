// lib/domain/money.ts — ADR-2: semua uang = Integer Rupiah.

/** Bulatkan ke integer rupiah — SATU kali pembulatan. */
export const roundRupiah = (n: number): number => Math.round(n);

/** Jumlahkan nilai integer rupiah (aman dari floating point karena input integer). */
export const sum = (values: number[]): number =>
  values.reduce((acc, v) => acc + v, 0);

/** Kurangi dengan dasar 0 — diskon tidak membuat total negatif. */
export const clampNonNegative = (n: number): number => (n < 0 ? 0 : n);

/** Format ringkas untuk pesan error: Rp10.000 */
export const formatRupiah = (n: number): string =>
  "Rp" + Math.abs(n).toLocaleString("id-ID");
