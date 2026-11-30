# Changelog

Semua perubahan tercatat dalam format [Keep a Changelog](https://keepachangelog.com/id/1.1.0/). Versi memakai [Semantic Versioning](https://semver.org/lang/id/).

## [0.1.0] - 2026-11-29

Rilis MVP pertama. Fokus: alur grosir dasar dari transaksi sampai stok dan piutang, dengan dukungan kasir offline dan pembatasan hak akses per role.

### Added

- Autentikasi berbasis username dengan cookie session `sid` (`httpOnly`), hash kata sandi memakai bcryptjs dan session memakai jose. Akun demo: `owner`, `admin`, `kasir1`; semula `mustChangePassword: true`.
- RBAC tiga role (OWNER/ADMIN/KASIR) dengan matriks permission terpusat di `src/lib/permissions.ts`, termasuk cakupan data `self` untuk kasir.
- Manajemen satuan dan konversi, produk dengan harga bertingkat, serta harga khusus per pelanggan.
- Penjualan Tunai/TEMPO dengan perhitungan ulang harga di server, pembayaran piutang, dan ringkasan piutang.
- Pembelian dan penerimaan barang, penyesuaian stok, riwayat pergerakan stok, dan laporan stok.
- Laporan penjualan, produk terlaris, stok, dan profit (profit khusus OWNER).
- Cetak faktur A4, surat jalan A4, dan struk 58 mm, dengan pencatatan jumlah cetak.
- PWA offline: outbox IndexedDB dan sinkronisasi batch transaksi melalui `/api/sync/transactions` dengan status per transaksi.
- Audit trail untuk aktivitas aplikasi.
- Seed data untuk pengembangan: 5 satuan, 5 produk bertingkat, 3 pelanggan, 2 supplier, pengaturan, purchase `SM-20261128-001`, dan stok awal. `SEED_DEMO=1` menambah transaksi demo.
- 43 modul route API beserta konvensi envelope `{ok, data, meta?}` / `{ok:false, error}`; dokumentasi di [API.md](./API.md).
- Test suite Vitest: 124 test lolos dalam 8 file. `npx tsc --noEmit` bersih.

### Changed

- Belum ada perubahan yang terdokumentasi untuk rilis ini; `0.1.0` adalah baseline.

### Fixed

- Belum ada perbaikan yang terdokumentasi untuk rilis ini; `0.1.0` adalah baseline.

### Removed

- Tidak ada yang dihapus pada rilis ini.

### Masih perlu sebelum produksi

Berdasarkan [SECURITY-AUDIT.md](./SECURITY-AUDIT.md), terdapat 9 temuan: **2 High, 1 Medium, 6 Low**. Aplikasi ini masih MVP dan **belum produksi-ready**.

**P0 — blocker keamanan:**

- **SYNC-01 (High):** replay race pada sinkronisasi transaksi; transaksi yang sama dapat diproses ulang secara konkuren.
- **SYNC-02 (High):** stok negatif dapat ter-commit pada jalur sinkronisasi.

**Prasyarat produksi lainnya yang belum tersedia:**

- Rate limiting pada login belum ada.
- Header keamanan CSP dan HSTS belum diterapkan.
- CSRF baru bergantung pada `SameSite=Lax` pada cookie `sid`.
- Audit untuk pencetakan ulang belum ada.
- SQLite dipakai untuk MVP; jalur upgrade PostgreSQL tercatat di [ARCHITECTURE.md](./ARCHITECTURE.md) dan belum dijalankan di rilis ini.
- Verifikasi build terakhir: lihat hasil `npm run build` (belum dikonfirmasi lolos pada dokumen ini).

## Link internal

- [README.md](./README.md)
- [API.md](./API.md)
- [ARCHITECTURE.md](./ARCHITECTURE.md)
- [SECURITY-AUDIT.md](./SECURITY-AUDIT.md)
