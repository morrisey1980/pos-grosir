# POS Grosir

Aplikasi point-of-sales (POS) untuk operasional grosir yang dibangun dengan Next.js App Router. Fokus utamanya adalah kebutuhan yang sering tidak tertangani oleh POS ritel sederhana: harga bertingkat per satuan, harga khusus per pelanggan, penjualan tempo/piutang, konversi satuan, dan transaksi kasir yang tetap bisa dicatat saat jaringan putus.

> Status: **MVP / belum produksi-ready**. Lihat [Catatan keamanan](#catatan-keamanan) dan [SECURITY-AUDIT.md](./SECURITY-AUDIT.md) sebelum deploying.

## Stack

| Lapisan | Teknologi |
| --- | --- |
| Framework | Next.js 15.5.29 (App Router), React 19.3.1 |
| Bahasa | TypeScript |
| Styling | Tailwind CSS 3.4.19 |
| Data | Prisma 6.19.3 + SQLite |
| Validasi | Zod 3.25.76 |
| Testing | Vitest 5.1.2 |
| Autentikasi | bcryptjs (hash kata sandi), jose (session) |
| Runtime | Node.js 22+ |

SQLite dipilih untuk MVP agar instalasi tidak memerlukan server database terpisah. Jalur upgrade ke PostgreSQL tercatat di [ARCHITECTURE.md](./ARCHITECTURE.md).

## Prasyarat

- Node.js 22 atau lebih baru
- npm

## Instalasi

```bash
npm install
npx prisma generate
npm run db:push
npm run seed
npm run dev
```

Buka `http://localhost:3000/login`.

Urutan ini penting: `db:push` membuat skema SQLite sesuai skema Prisma, `generate` menghasilkan Prisma Client yang dipakai aplikasi, dan `seed` mengisi data master serta akun demo. Tanpa `seed`, halaman login tidak memiliki akun yang bisa dipakai.

## Akun demo

Login memakai **username**, bukan email.

| Username | Kata sandi | Role |
| --- | --- | --- |
| `owner` | `Owner123!` (atau nilai env `SEED_OWNER_PASSWORD`) | OWNER |
| `admin` | `Admin123!` | ADMIN |
| `kasir1` | `Kasir123!` | KASIR |

Semua akun demo dibuat dengan `mustChangePassword: true`, jadi kata sandi demo wajib diganti saat login pertama. Ini mencegah kredensial contoh tetap aktif di lingkungan yang lebih terbuka.

Role **MASTER** adalah akun teknis untuk pemeliharaan dan **tidak** disediakan oleh `seed`. Buat manual dengan `scripts/create-master.ts` (wajib env `MASTER_USERNAME` dan `MASTER_PASSWORD` minimal 12 karakter — tidak ada kata sandi default di repo):

```bash
MASTER_USERNAME=master MASTER_PASSWORD='<kata-sandi-kuat>' npx tsx scripts/create-master.ts
```

Kredensial akun master di host ini disimpan di luar repo (`~/.local/share/pos/master-credentials.txt`, mode `600`) dan **wajib diganti** setelah login pertama.

Data yang dibuat `seed`: 5 satuan, 5 produk dengan harga bertingkat, 3 pelanggan, 2 supplier, pengaturan aplikasi, purchase order `SM-20261128-001`, dan stok awal. Set `SEED_DEMO=1` saat menjalankan seed jika ingin transaksi demo ikut terisi.

## Alur per role

Hak akses berasal dari matriks permission di `src/lib/permissions.ts`, bukan dari pengecekan role yang tersebar di komponen. Ringkasannya:

| Role | Alur utama | Batasan |
| --- | --- | --- |
| OWNER | Penjualan, pembelian, stok, harga, pelanggan, supplier, laporan (termasuk profit), kelola pengguna, pengaturan, audit log | Tidak ada |
| ADMIN | Operasional harian: transaksi, pembelian penerimaan, stok & penyesuaian, harga, pelanggan, supplier, laporan penjualan/stok/produk terlaris | Tidak memiliki `cost.view`, `report.profit`, `user.manage`, `settings.manage`, `audit.view` |
| KASIR | Membuat penjualan, melihat penjualan milik sendiri, melihat produk & stok, melihat transaksi pelanggan, laporan penjualan sendiri, sinkronisasi transaksi offline | Hanya `sale.create`, `sale.view.self`, `product.view`, `stock.view`, `customer.view.transaction`, `report.sales.self` |
| MASTER | Akun teknis: seluruh izin OWNER untuk operasional, pemeliharaan sistem, dan audit — **kecuali** data modal & laporan laba | Tidak memiliki `cost.view` dan `report.profit`; satu-satunya role yang boleh membuat/mempromosikan MASTER |

Alur khas kasir: pilih produk → tentukan satuan (harga bertingkat dihitung ulang dari konversi) → pilih pelanggan → pilih Tunai atau TEMPO → cetak struk 58 mm, surat jalan A4, atau faktur A4. Jika perangkat offline, transaksi masuk ke outbox IndexedDB lalu dikirim lewat `POST /api/sync/transactions` saat koneksi kembali. Detail kontrak API ada di [API.md](./API.md).

## Scan barcode di kasir

Halaman `/kasir` menerima barcode lewat dua jalur yang bisa dipakai bergantian:

| Mode | Cara kerja | Catatan |
| --- | --- | --- |
| **Scanner HID/USB/Bluetooth** | Perangkat mengirim karakter seperti keyboard, diakhiri `Enter` | Bekerja saat fokus di kolom scan maupun lewat listener global `keydown` saat fokus bukan di input. Syarat listener global: jeda antar karakter ≤ 50 ms, diakhiri `Enter`, kode ≥ 4 karakter, dedupe 500 ms, dan listener nonaktif saat modal/struk terbuka. |
| **Scan kamera** | Modal pratinjau dengan pemilih kamera (`<select>`), tombol **Senter** bila perangkat mendukung, dan tombol **Layar penuh** | Deteksi memakai `BarcodeDetector` bila tersedia (Chrome/Android), fallback lazy `@zxing/browser` untuk perangkat tanpa API tersebut (mis. iOS/Safari). Format: ean_13, ean_8, code_128, code_39, upc_a, upc_e, itf, qr_code. |

Hasil scan langsung masuk keranjang. Jika produk tidak ditemukan, muncul toast dan modal **Menu Produk** terbuka dengan kata kunci hasil scan. Lookup memakai `GET /api/products/barcode/[code]` (izin `product.view`): prioritas field `barcode`, lalu fallback SKU (persis atau UPPERCASE). Saat offline, lookup memakai cache IndexedDB (barcode/SKU/nama), jadi scan tetap bisa dipakai sebelum sinkronisasi.

Kamera hanya berjalan di **HTTPS atau localhost**; server mengirim `Permissions-Policy: camera=(self), microphone=()`. Izin kamera diminta per-browser dan bisa dicabut kapan saja, jadi tidak perlu konfigurasi tambahan di server selain header tersebut.

Tombol **Layar penuh** (di samping **Senter**) memakai Fullscreen API native (`requestFullscreen`/`webkitRequestFullscreen`) agar pratinjau kamera mengisi layar tanpa UI browser. Bila API tidak didukung atau permintaannya ditolak, aplikasi jatuh ke mode *immersive* CSS: modal memenuhi viewport dan scroll `body` dikunci, sehingga tampilan tetap lapang walau browser menolak fullscreen. Keluar lewat tombol **✕ Keluar layar penuh**, dan mode ini otomatis berakhir saat modal ditutup. Pemilih kamera dan senter tetap tersedia di panel bawah.

Di **iPhone Safari**, Fullscreen API untuk elemen tidak didukung, sehingga kamera selalu memakai mode *immersive* dan UI browser tetap terlihat. Untuk pengalaman paling lapang, pasang aplikasi ke Home Screen (PWA) — lihat catatan PWA di [Fitur utama](#fitur-utama).

### Troubleshooting scan

| Gejala | Penyebab & solusi |
| --- | --- |
| Pesan izin kamera ditolak | Izin kamera diblokir di pengaturan situs/browser. Izinkan kamera untuk origin ini, lalu tekan **Coba lagi**. |
| Kamera tidak ditemukan | Tidak ada kamera yang terdeteksi, atau kamera sedang dipakai aplikasi lain. Tutup aplikasi lain, periksa pemilih kamera, lalu muat ulang halaman. |
| Scan kamera tidak jalan di iOS/Safari | `BarcodeDetector` tidak tersedia, sehingga aplikasi memakai fallback `@zxing/browser`. Pastikan halaman dibuka lewat HTTPS dan tunggu modul fallback selesai dimuat sebelum mengarahkan kamera. |

## Deploy demo (subpath)

- Deploy demo memakai subpath `/demo-vibeumkm-grosir` (bukan root domain).
- `NEXT_PUBLIC_BASE_PATH` harus di-inline saat build agar aset/route mengikuti subpath; `next.config.ts` memakai `output: "standalone"`.
- `.env.production` hanya disimpan di server (mode `600`, jangan commit). Jangan tulis secret ke repo.
- Nginx melakukan `proxy_pass` ke aplikasi di subpath yang sama.
- Langkah lengkap, rollback, dan verifikasi ada di `deploy/README-deploy.md`. Artefak terkait: `Dockerfile` dan `docker-compose.demo.yml`.

## Mode pemeliharaan

OWNER atau MASTER dapat menyalakan mode pemeliharaan saat melakukan perawatan sistem. Saat aktif:

- Pengguna non-MASTER (termasuk OWNER) yang membuka aplikasi melihat **layar peringatan generik** ("Sistem dalam pemeliharaan") tanpa alasan/detail teknis.
- Endpoint selain allowlist (`/api/auth/me`, `/api/auth/logout`, `/api/maintenance`, `/api/health`) mengembalikan **HTTP 503** dengan kode `MAINTENANCE_MODE` dan pesan generik. Ini menjaga data dan mencegah perubahan setengah jadi.
- **MASTER tetap bisa bekerja** dan melihat alasan/detail asli, termasuk pesan error internal untuk diagnosis.
- OWNER tetap bisa **mematikan** pemeliharaan dari layar generik lewat tombol "Nonaktifkan Pemeliharaan".
- Setiap perubahan status dicatat di audit (`MAINTENANCE_ENABLED` / `MAINTENANCE_UPDATED` / `MAINTENANCE_DISABLED`); detail audit diredaksi untuk pembaca non-MASTER.

Endpoint terkait: `GET /api/maintenance` (semua sesi; non-MASTER hanya `{active}`), `PATCH /api/maintenance` (izin `maintenance.manage`), dan `GET /api/health` (publik, `{ok, status, maintenance}`). Status disimpan di tabel `SystemState` (singleton) — additive, tidak mengubah data lama.

## Perintah

| Perintah | Fungsi |
| --- | --- |
| `npm run dev` | Menjalankan server pengembangan di `http://localhost:3000` |
| `npm run build` | Build produksi Next.js |
| `npm run start` | Menjalankan hasil build |
| `npm run lint` | Menjalankan lint |
| `npm test` | Menjalankan seluruh test Vitest sekali jalan |
| `npm run test:watch` | Menjalankan Vitest dalam mode watch |
| `npm run seed` | Mengisi data master dan akun demo |
| `npm run db:push` | Menyinkronkan skema Prisma ke SQLite |
| `npm run db:generate` | Menghasilkan Prisma Client dari skema |
| `npm run db:reset` | Mengulang skema/data database lokal |
| `npm run backup:healthcheck` | Memeriksa kesehatan backup (exit 0 = sehat, 1 = gagal) |

Pemeriksaan tipe: `npx tsc --noEmit`.

## Catatan deployment

- `TRUST_PROXY` **tidak diset secara default**; nilai yang dikenal hanya `1` atau `"true"` (nilai lain diabaikan). Jangan diset kecuali aplikasi benar-benar berada di belakang reverse proxy tepercaya; bila diset sembarangan, klien dapat memalsukan IP lewat `X-Forwarded-For` untuk menghindari throttle login.
- Jika diset (`1` atau `"true"`), aplikasi memakai **entri terakhir** `x-forwarded-for` atau `x-real-ip` sebagai IP klien. Tanpa itu, IP dicatat sebagai `unknown` (lihat [Status Remediasi](./SECURITY-AUDIT.md#status-remediasi-30-nov-2026)).
- `APP_ORIGIN` / `ALLOWED_ORIGINS` adalah **allowlist origin untuk mutasi** (`POST`/`PATCH`/`PUT`/`DELETE`), dipisah koma atau spasi. Bila kosong, aplikasi fallback ke origin request agar dev/LAN tetap berfungsi; di produksi kondisi ini memunculkan warning **sekali per proses**. Isi allowlist dengan origin aplikasi yang sah saat deployment (lihat [Remediasi P1](./SECURITY-AUDIT.md#remediasi-p1-30-nov-2026)).
- Header keamanan: `Strict-Transport-Security` aktif **hanya di produksi** (`NODE_ENV=production`) dan dimaksudkan untuk deployment HTTPS; tidak dikirim di dev/HTTP LAN. `Content-Security-Policy-Report-Only` dipakai untuk observasi (bukan enforce) dan tidak memaksa `upgrade-insecure-requests`. `Permissions-Policy` mengizinkan kamera untuk origin sendiri (`camera=(self)`) dan mematikan mikrofon (`microphone=()`), sejalan dengan fitur scan kamera di `/kasir`. Service worker memakai `CACHE_VERSION = "pos-grosir-v7"` (precache aset statis, halaman dinamis network-only); alur notifikasi PWA tidak berubah.
- `AUDIT_SECRET` (grup audit) **wajib diisi di produksi**: tanpa itu tidak ada baris audit unsealed yang ditulis dan muncul `[audit-alert] AUDIT_SECRET_MISSING_IN_PRODUCTION`. Jangan memakai nilai demo atau menyimpannya di repo.
- `BACKUP_RCLONE_CONFIG` meng-override path config `rclone` untuk offsite; tanpa itu, `RCLONE_CONFIG` memakai default bawaan kode (`scripts/lib/backup-config.ts`). Di host saat ini di-override ke `/home/ferrymorrisey/.config/rclone/rclone.conf` (mode 600, di luar repo) dengan remote `pos-backup:` (Google Drive).
- `BACKUP_MAX_STATUS_AGE_HOURS` mengatur usia maksimal `lastSuccessAt` untuk healthcheck/prune (default 25 jam).
- `BACKUP_AGE_IDENTITY_FILE` berisi path file identity `age` berizin `0600` yang ditulis sementara dari password manager untuk `verify`/`restore` — bukan literal kunci; jangan menyimpan kunci di env atau repo.
- Skrip backup terimplementasi dan **sudah terjadwal** lewat crontab user: `0 8-20 * * *` hourly (via wrapper `/home/ferrymorrisey/.local/bin/pos-backup-run.sh`) dan `30 20 * * *` healthcheck (`pos-backup-healthcheck.sh`), di luar jam operasional menunggu keputusan Owner. Offsite Google Drive aktif dengan readback hash; drill RPO/RTO **LULUS** terukur 5 Des 2026 (backup 1,11 s; restore 1,06 s). `npm run backup:healthcheck` juga dapat dijalankan manual; **belum ada notifikasi eksternal**. `deploy/pos-backup.cron` tetap template, bukan mekanisme yang berjalan. Rincian: [BACKUP-PLAN.md](./docs/BACKUP-PLAN.md).
- Akun demo tetap `owner/Owner123!`, `admin/Admin123!`, dan `kasir1/Kasir123!` — login memakai **username**, bukan email (lihat [Akun demo](#akun-demo)).
- Perintah dev kanonik: `npm run dev -- -H 0.0.0.0`. Log dev: `/tmp/pos-dev.log`; PID: `/tmp/pos-dev.pid`.
- **Jangan menjalankan `npm run build` saat dev server perlu tetap hidup**: build produksi menimpa direktori `.next` yang dipakai dev server. Hentikan dev server lebih dulu atau build di lingkungan terpisah.

## Verifikasi

- `npm test`: verifikasi terakhir yang tercatat **239 test (24 file) hijau** (7 Des 2026, suite termasuk role MASTER, layanan pemeliharaan, guard 503, dan anti-leak data modal untuk MASTER). Setelah tanggal itu ditambah suite `tests/barcode/scan.test.ts` (helper murni scan) dan `tests/api/products-barcode.test.ts` (lookup barcode/SKU); angka total di atas **belum** menghitung suite baru tersebut.
- `npx tsc --noEmit`: exit 0, bersih.
- Build: verifikasi build terakhir — lihat hasil `npm run build` (belum dikonfirmasi lolos pada dokumen ini, jangan menganggap build produksi terverifikasi). Rincian verifikasi remediasi ada di [Status Remediasi](./SECURITY-AUDIT.md#status-remediasi-30-nov-2026).
- **Production-ready: NO** — review final P1 `PASS` dan `Code-ready: YES`. Jalur backup sudah berjalan: crontab user terpasang (hourly 08:00–20:00 WIB), flashdisk terpasang & terverifikasi, kunci age sudah dites, drill RPO/RTO **LULUS** (backup 1,11 s / restore 1,06 s / gabungan ~2,17 s ≤ 1800 s), offsite Google Drive aktif dengan readback hash identik. Sisa blocker operasional yang jujur: `APP_ORIGIN`/`ALLOWED_ORIGINS` kosong, notifikasi eksternal belum ada (ditunda Owner), crontab di luar jam operasional menunggu Owner, dan client_id rclone shared akan pensiun 2026. Ini bukan defect kode; rincian di [Remediasi P1](./SECURITY-AUDIT.md#remediasi-p1-30-nov-2026).

## Fitur utama

- Harga bertingkat per produk/satuan dan harga khusus per pelanggan.
- Penjualan Tunai/TEMPO dengan piutang, pembayaran piutang, dan ringkasan piutang.
- Stok dengan konversi satuan, penyesuaian, pergerakan stok, dan laporan stok.
- Cetak faktur A4, surat jalan A4, dan struk 58 mm.
- PWA offline: outbox IndexedDB + sinkronisasi transaksi.
- **Scan barcode di kasir** dengan dua mode: scanner HID/USB/Bluetooth (keyboard-wedge) dan scan kamera (pemilih kamera + tombol senter). Modal kamera punya tombol **Layar penuh** yang memakai Fullscreen API native, dengan fallback *immersive* CSS bila API tidak tersedia.
- **Tombol layar penuh aplikasi** (⛶) di header global untuk memfullscreen-kan seluruh halaman; disembunyikan otomatis bila browser tidak mendukung.
- **PWA layar penuh**: manifest memakai `display: "fullscreen"` (dengan `display_override`) sehingga aplikasi yang dipasang ke Home Screen berjalan tanpa UI browser. Berlaku hanya setelah dipasang; iOS mengabaikan manifest fullscreen dan tetap memakai perilaku standalone.
- RBAC OWNER/ADMIN/KASIR/MASTER dan audit trail.
- **Mode pemeliharaan** manual (toggle OWNER/MASTER) dengan pesan generik untuk pengguna lain dan visibilitas penuh untuk MASTER.
- Halaman kasir yang **identik antar role**; server tetap menegakkan izin `sale.create` dan menyembunyikan harga modal.

## Struktur utama

| Path | Isi |
| --- | --- |
| `src/app/api/**/route.ts` | 43 modul route API ( beberapa menyediakan lebih dari satu method) |
| `src/lib/permissions.ts` | Sumber kebenaran matriks role → permission |
| `SECURITY-AUDIT.md` | Temuan dan risiko keamanan |
| `ARCHITECTURE.md` | Keputusan arsitektur dan jalur upgrade database |

## Catatan keamanan

`SECURITY-AUDIT.md` mencatat **9 temuan**: 2 High, 3 Medium, dan 4 Low. Dua temuan High adalah **SYNC-01** (replay race pada sinkronisasi) dan **SYNC-02** (stok negatif bisa ter-commit). Daftar dan deskripsi temuan asli dipertahankan apa adanya.

Per 30 Nov 2026, blocker P0 **SYNC-01**, **SYNC-02**, dan **AUTH-01** (rate limiting login) dinyatakan **Tertutup**, demikian pula 4 temuan review lanjutan (IP spoof, throttle race, replay parsial, scope replay). Rincian bukti dan hasil verifikasi ada di [Status Remediasi](./SECURITY-AUDIT.md#status-remediasi-30-nov-2026).

Temuan P1 **AUDIT-01**, **OBS-01**, **PRINT-01**, **SCOPE-01**, dan **CONFIG-01** juga sudah masuk remediasi P1 dan dinyatakan **Tertutup — diverifikasi security 30 Nov 2026** (seal/rantai audit, `auditStrict`/`auditStrictInTx`, audit cetak ulang, audit `SYNC_STATUS_VIEWED` dengan scope, serta HSTS/CSP report-only). **AUTH-02 juga sudah Tertutup — diverifikasi security 30 Nov 2026**: smoke HTTP same-local/same-LAN lolos CSRF, cross-local/cross-LAN/evil/cross-site ditolak 403, dan probe forwarded eksternal dengan `TRUST_PROXY=1` tanpa allowlist juga ditolak 403. Rincian bukti ada di [Remediasi P1](./SECURITY-AUDIT.md#remediasi-p1-30-nov-2026).

Meskipun review kode P1 `PASS` dan `Code-ready: YES`, repositori ini tetap **Production-ready: NO** karena blocker operasional tersisa (`APP_ORIGIN`/`ALLOWED_ORIGINS` kosong, notifikasi eksternal ditunda Owner, crontab di luar jam operasional menunggu Owner, client_id rclone shared akan pensiun 2026), bukan karena defect kode. Jalur backup sendiri sudah berjalan dan terverifikasi (crontab user, flashdisk, drill RPO/RTO LULUS, offsite readback identik).

## Link internal

- [ARCHITECTURE.md](./ARCHITECTURE.md) — arsitektur dan jalur migrasi PostgreSQL
- [API.md](./API.md) — konvensi envelope, daftar endpoint, dan contoh request
- [SECURITY-AUDIT.md](./SECURITY-AUDIT.md) — temuan keamanan
- [CHANGELOG.md](./CHANGELOG.md) — ringkasan rilis
