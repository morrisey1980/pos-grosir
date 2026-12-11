# Changelog

Semua perubahan tercatat dalam format [Keep a Changelog](https://keepachangelog.com/id/1.1.0/). Versi memakai [Semantic Versioning](https://semver.org/lang/id/).

## [Unreleased] - 2026-12-06

Penambahan role teknis MASTER, mode pemeliharaan manual, perbaikan navigasi halaman, serta dua mode scan barcode di halaman kasir.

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
- **Scan kamera di `/kasir`**: modal pratinjau, pemilih kamera (`<select>`), dan tombol **Senter** bila perangkat mendukung. Deteksi memakai `BarcodeDetector` bila tersedia (Chrome/Android) dan fallback lazy `@zxing/browser` untuk perangkat tanpa API itu (mis. iOS/Safari). Format yang didukung: ean_13, ean_8, code_128, code_39, upc_a, upc_e, itf, qr_code.
- Pesan error kamera yang ramah (izin ditolak, kamera tidak ditemukan, butuh HTTPS) dengan tombol **Coba lagi**, plus lookup offline lewat cache IndexedDB (barcode/SKU/nama).
- Test baru: `tests/barcode/scan.test.ts` (helper murni scan) dan `tests/api/products-barcode.test.ts` (lookup barcode/SKU), di luar angka total 239 test yang tercatat sebelumnya.
- **Layar penuh kamera** di modal Scan Barcode: tombol **Layar penuh** di samping Senter memakai Fullscreen API native (`requestFullscreen`/`webkitRequestFullscreen`), dengan fallback *immersive* CSS (modal memenuhi viewport, scroll `body` dikunci) bila API tidak didukung/ditolak. Keluar lewat tombol **✕ Keluar layar penuh**; mode berakhir otomatis saat modal ditutup.
- **Tombol layar penuh aplikasi** (⛶) di header global (`AppShell`) untuk memfullscreen-kan `document.documentElement`; tidak ditampilkan bila browser tidak mendukung, dengan `aria-pressed` dan label aksesibel.
- **PWA fullscreen**: `src/app/manifest.ts` memakai `display: "fullscreen"` dan `display_override: ["fullscreen", "standalone"]` (berlaku setelah aplikasi dipasang).
- Helper `src/lib/fullscreen.ts` (`supportsFullscreen`, `getFullscreenElement`, `requestElementFullscreen`, `exitFullscreen`, `FULLSCREEN_EVENTS`) dan suite `tests/fullscreen/fullscreen.test.ts` (14 test).

### Changed

- Saat pemeliharaan aktif, endpoint non-allowlist mengembalikan **503 `MAINTENANCE_MODE`** dengan pesan generik untuk non-MASTER; MASTER tetap bekerja dan melihat detail. Allowlist: `/api/auth/me`, `/api/auth/logout`, `/api/maintenance`, `/api/health`.
- Halaman kasir kini **identik antar role** (tanpa conditional permission di UI); server tetap menegakkan `sale.create`.
- Cache IndexedDB naik ke versi 2 dan **tidak pernah** menyimpan `costPrice`/`lastCostPrice`/`unitCost`/`profit`/`margin` untuk role mana pun; cache lama dibersihkan saat upgrade.
- Pengecekan data modal dipindah ke permission `cost.view` (bukan cek role langsung).
- Service worker naik ke `CACHE_VERSION = "pos-grosir-v7"`; strategi cache tetap: aset statis di-precache, halaman/RSC dinamis network-only.
- Header `Permissions-Policy: camera=(self), microphone=()` dikirim agar scan kamera hanya memakai kamera perangkat sendiri dan mikrofon tetap mati.
- Endpoint `GET /api/products/barcode/[code]` kini memprioritaskan `barcode` lalu fallback SKU (persis atau UPPERCASE), dengan izin `product.view` dan `404 NOT_FOUND` bila tidak ada yang cocok.

### Fixed

- Menu sidebar (Produk, Pelanggan, Supplier, Stok, Piutang, Penjualan, Pengguna, Pengaturan) yang sebelumnya 404 akibat folder route berbahasa Inggris; folder di-rename ke path Indonesia dan `/laporan` diarahkan ke `/laporan/penjualan`.
- Perbaikan halaman stok agar sesuai bentuk respons `apiGet` (`body.data`) dan field report/movement setelah rename rute ke `/stok`.
- Scanner HID kini juga menangkap input lewat listener global `keydown` saat fokus bukan di kolom scan (jeda antar karakter ≤ 50 ms, diakhiri `Enter`, kode ≥ 4 karakter), dan otomatis nonaktif saat modal/struk terbuka.
- Anti-dobel scan: kode yang sama dalam 500 ms diabaikan agar satu barcode tidak masuk keranjang dua kali.
- Lookup barcode dengan input SKU tidak lagi gagal karena perbedaan kapitalisasi (fallback SKU persis + UPPERCASE).

### Removed

- Komponen `ProductPicker.tsx` dihapus; pemilihan produk yang tidak ditemukan kini memakai modal **Menu Produk** dengan kata kunci hasil scan.
- Hook `hooks/useBarcodeScanner.ts` dihapus; logika scan dipindah ke helper yang diuji `tests/barcode/scan.test.ts`.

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
