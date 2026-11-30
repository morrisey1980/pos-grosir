// Format rupiah & tanggal Indonesia (semua tampilan memakai ini).

const rupiah = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

const angka = new Intl.NumberFormat("id-ID");

export function formatRupiah(value: number | null | undefined): string {
  return rupiah.format(value ?? 0);
}

export function formatNumber(value: number | null | undefined): string {
  return angka.format(value ?? 0);
}

export function formatDateID(value: string | Date | null | undefined, withTime = false): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const datePart = new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(date);
  if (!withTime) return datePart;
  const timePart = new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(date);
  return `${datePart} ${timePart} WIB`;
}

export function formatTimeID(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

export function todayISO(): string {
  const now = new Date();
  const local = new Date(now.getTime() + 7 * 60 * 60 * 1000); // Asia/Jakarta (UTC+7)
  return local.toISOString().slice(0, 10);
}

/** Nilai input type="date" dari Date lokal toko. */
export function dateInputValue(date: Date = new Date()): string {
  return todayISO();
}

const KATA = [
  "", "Satu", "Dua", "Tiga", "Empat", "Lima", "Enam", "Tujuh", "Delapan", "Sembilan",
  "Sepuluh", "Sebelas",
];

function terbilangN(n: number): string {
  if (n < 12) return KATA[n];
  if (n < 20) return `${terbilangN(n - 10)} Belas`;
  if (n < 100) return `${KATA[Math.floor(n / 10)]} Puluh ${terbilangN(n % 10)}`.trim();
  if (n < 200) return `Seratus ${terbilangN(n - 100)}`.trim();
  if (n < 1000) return `${KATA[Math.floor(n / 100)]} Ratus ${terbilangN(n % 100)}`.trim();
  if (n < 2000) return `Seribu ${terbilangN(n - 1000)}`.trim();
  if (n < 1_000_000)
    return `${terbilangN(Math.floor(n / 1000))} Ribu ${terbilangN(n % 1000)}`.trim();
  if (n < 1_000_000_000)
    return `${terbilangN(Math.floor(n / 1_000_000))} Juta ${terbilangN(n % 1_000_000)}`.trim();
  if (n < 1_000_000_000_000)
    return `${terbilangN(Math.floor(n / 1_000_000_000))} Milyar ${terbilangN(n % 1_000_000_000)}`.trim();
  return String(n);
}

export function terbilang(value: number): string {
  if (!value) return "Nol Rupiah";
  return `${terbilangN(Math.abs(Math.round(value)))} Rupiah`;
}
