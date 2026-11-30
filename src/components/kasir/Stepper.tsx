"use client";

// Stepper wizard kasir. Hanya mengurus navigasi & progres; tidak menyimpan
// state transaksi. Tombolke depan dikelola halaman lewat canGoTo().

export type KasirStep = 1 | 2 | 3;

const STEPS: { id: KasirStep; label: string; caption: string }[] = [
  { id: 1, label: "Pilih Barang", caption: "Cari atau scan produk" },
  { id: 2, label: "Periksa Pesanan", caption: "Satuan, jumlah, harga" },
  { id: 3, label: "Bayar & Selesai", caption: "Pelanggan dan pembayaran" },
];

export interface StepperProps {
  current: KasirStep;
  canGoTo: (step: KasirStep) => boolean;
  onSelect: (step: KasirStep) => void;
}

export function Stepper({ current, canGoTo, onSelect }: StepperProps) {
  return (
    <nav
      aria-label="Progres transaksi"
      className="sticky top-16 z-20 mb-4 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-sm backdrop-blur"
    >
      <ol className="flex items-center gap-1 sm:gap-2">
        {STEPS.map((step, index) => {
          const active = step.id === current;
          const enabled = !active && canGoTo(step.id);
          const done = step.id < current && canGoTo(step.id);

          return (
            <li key={step.id} className="flex min-w-0 flex-1 items-center gap-1 sm:gap-2">
              <button
                type="button"
                onClick={() => onSelect(step.id)}
                disabled={!enabled}
                aria-current={active ? "step" : undefined}
                className={[
                  "flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-xl border px-2 py-2 text-left transition-colors sm:px-3",
                  "focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600",
                  active
                    ? "border-teal-600 bg-teal-50 text-teal-900"
                    : done
                      ? "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      : "border-slate-100 bg-slate-50 text-slate-400",
                ].join(" ")}
              >
                <span
                  aria-hidden
                  className={[
                    "grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-bold",
                    active
                      ? "bg-teal-700 text-white"
                      : done
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-200 text-slate-500",
                  ].join(" ")}
                >
                  {done ? "✓" : step.id}
                </span>
                <span className="min-w-0">
                  <span
                    className={[
                      "block truncate text-sm sm:text-base",
                      active ? "font-bold" : done ? "font-semibold" : "font-medium",
                    ].join(" ")}
                  >
                    {step.label}
                  </span>
                  <span
                    className={[
                      "hidden truncate text-sm sm:block",
                      active ? "text-teal-700" : "text-slate-500",
                    ].join(" ")}
                  >
                    {step.caption}
                  </span>
                </span>
              </button>
              {index < STEPS.length - 1 && (
                <span aria-hidden className="shrink-0 text-sm font-bold text-slate-300">
                  →
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
