/**
 * Validasi env saat server start (bukan saat request). Bila secret wajib
 * hilang di produksi, container harus gagal start agar health tidak hijau
 * palsu dan login tidak meninggalkan sesi yatim.
 */
export async function register(): Promise<void> {
  // Jangan jalankan saat fase build (env runtime belum tentu tersedia).
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.npm_lifecycle_event === "build") return;
  if (process.env.NODE_ENV !== "production") return;

  const missing = ["SESSION_SECRET", "AUDIT_SECRET"].filter(
    (key) => !process.env[key]
  );
  if (missing.length > 0) {
    throw new Error(`[startup] Env wajib belum di-set: ${missing.join(", ")}`);
  }
}
