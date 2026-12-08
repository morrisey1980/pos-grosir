# Changelog

Semua perubahan tercatat dalam format [Keep a Changelog](https://keepachangelog.com/id/1.1.0/). Versi memakai [Semantic Versioning](https://semver.org/lang/id/).

## [Unreleased] - 2026-12-06

Penambahan role teknis MASTER dan mode pemeliharaan manual, plus perbaikan navigasi halaman.

### Added

- Role **MASTER**: akun teknis dengan seluruh izin OWNER kecuali `cost.view` dan `report.profit`. Memegang `maintenance.manage`, `audit.view`, `user.manage`, `settings.manage`. Hanya MASTER yang dapat membuat/mempromosikan MASTER; MASTER tidak bisa menurunkan/menonaktifkan dirinya dan MASTER terakhir dilindungi.
- Skrip `scripts/create-master.ts` (env `MASTER_USERNAME`, `MASTER_PASSWORD` min 12 karakter; tanpa kata sandi default di repo).
- **Mode pemeliharaan manual** via tabel `SystemState` (singleton, additive) dan endpoint:
  - `GET /api/maintenance` — semua sesi; non-MASTER hanya `{active}`, MASTER menerima `{active, reason, detail, startedAt, startedBy}`.
  - `PATCH /api/maintenance` — izin `maintenance.manage`; `reason` wajib saat mengaktifkan.
  - `GET /api/health` — publik, `{ok, status, maintenance}`.
- Halaman `/maintenance`, layar peringatan generik, banner, dan kartu kontrol di pengaturan.
- Deploy demo subpath `/demo-vibeumkm-grosir` (basePath/assetPrefix, manifest dinamis, service worker v4, `output: standalone`, `Dockerfile` + `docker-compose.demo.yml` + nginx).
- Operasional demo: HTTP Basic Auth (nginx, health tetap publik), reset DB harian 03:00 WIB (`deploy/reset-demo.sh`), dan monitoring 5 menit + auto-restart (`deploy/monitor-demo.sh`, `/etc/cron.d/pos-demo`).

### Changed

- Saat pemeliharaan aktif, endpoint non-allowlist mengembalikan **503 `MAINTENANCE_MODE`** dengan pesan generik untuk non-MASTER; MASTER tetap bekerja dan melihat detail. Allowlist: `/api/auth/me`, `/api/auth/logout`, `/api/maintenance`, `/api/health`.
- Halaman kasir kini **identik antar role** (tanpa conditional permission di UI); server tetap menegakkan `sale.create`.
- Cache IndexedDB naik ke versi 2 dan **tidak pernah** menyimpan `costPrice`/`lastCostPrice`/`unitCost`/`profit`/`margin` untuk role mana pun; cache lama dibersihkan saat upgrade.
- Pengecekan data modal dipindah ke permission `cost.view` (bukan cek role langsung).

### Fixed

- Menu sidebar (Produk, Pelanggan, Supplier, Stok, Piutang, Penjualan, Pengguna, Pengaturan) yang sebelumnya 404 akibat folder route berbahasa Inggris; folder di-rename ke path Indonesia dan `/laporan` diarahkan ke `/laporan/penjualan`.
- Perbaikan halaman stok agar sesuai bentuk respons `apiGet` (`body.data`) dan field report/movement setelah rename rute ke `/stok`.

### Security

- Pesan error internal asli hanya ditampilkan ke MASTER; role lain menerima pesan generik.
- Detail audit `MAINTENANCE_*` diredaksi untuk pembaca non-MASTER.
- Body 503 pemeliharaan tidak pernah memuat alasan/detail/stack.
- Validasi parameter `next` di halaman login menolak open redirect (termasuk setelah strip basePath: `//host`, backslash, karakter kontrol, skema absolut).
- Boundary `stripBasePath` diperbaiki di middleware dan guard (`/base` vs `/baseX`) agar klasifikasi rute publik/maintenance tidak salah.
- Audit fail-fast di produksi bila `AUDIT_SECRET` kosong (kegagalan seal tidak lagi ditelan untuk event keamanan).
- Service worker menghapus `PAGE_CACHE` saat logout/sesi berakhir dan tidak lagi mem-precache `/kasir`, mengurangi risiko data sesi lama terbaca di perangkat bersama.
- Service worker v5: tidak mem-precache `/`, hanya menyimpan aset statis, request RSC/GET dinamis network-only, dan `CLEAR_PAGE_CACHE` menghapus `PAGE_CACHE` + `STATIC_CACHE`.
- Validasi env saat startup (`src/instrumentation.ts`): `SESSION_SECRET`/`AUDIT_SECRET` wajib di produksi agar container gagal start, bukan gagal per-request.
- Seed wajib `SEED_OWNER_PASSWORD` (tanpa fallback `Owner123!`) dan tidak lagi mencetak kredensial ke log.
- `deploy/reset-demo.sh`: guard `DATABASE_URL=file:/data/pos.db`, stop app sebelum `--force-reset`, start setelahnya.
- `deploy/monitor-demo.sh`: backoff recreate 1x/15 menit, alert state-change opsional via `ALERT_WEBHOOK_URL`, log mode 600.
- nginx: `limit_req` pada location demo (rate limit Basic Auth).
- Test suite diperluas: total **239 test (24 file)** mencakup matriks RBAC MASTER, layanan pemeliharaan, guard 503/allowlist, dan anti-leak data modal untuk MASTER.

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
