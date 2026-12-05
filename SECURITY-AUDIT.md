# Security Audit — POS Grosir

**Tanggal:** 2026-11-29  
**Jenis:** Audit baca-kode (read-only), tidak ada perubahan kode aplikasi  
**Status keseluruhan:** RBAC dan pemisahan data owner **sebagian besar baik**; ada beberapa temuan yang perlu ditindaklanjuti sebelum produksi, terutama pada jalur sinkronisasi offline.

---

## 1. Ringkasan eksekutif

Implementasi keamanan inti sudah solid: pembagian izin OWNER/ADMIN/KASIR eksplisit dengan prinsip *default deny*, verifikasi sesi dua lapis (HMAC stateless di middleware + resolusi session table di guard), serializer yang menyembunyikan `costPrice`/`lastCostPrice`/`supplierId` dari non-OWNER, validasi Zod terpusat, serta audit log untuk aksi sensitif utama. Tidak ditemukan raw SQL, endpoint upload, atau konkatenasi query yang berisiko injeksi dalam area yang dibaca.

Dua risiko High berada di jalur sinkronisasi: (1) idempotensi batch bergantung pada baris `AuditLog` yang penulisannya di-*swallow* dan tidak atomik, sehingga dua batch dengan `batchId` sama yang masuk bersamaan berpotensi diproses dua kali; (2) sync sengaja mengizinkan stok negatif dan transaksi tetap ter-commit meskipun sudah dilabeli `conflict`. Keduanya berdampak pada integritas data keuangan/stok.

Temuan menengah/rendah meliputi: tidak ada rate limiting/login lockout, perlindungan CSRF hanya bergantung pada `SameSite=Lax`, cakupan audit untuk beberapa aksi sensitif perlu verifikasi lanjutan, semantik izin `sync/status` dan `settings.GET` agak longgar, serta tidak adanya jejak audit untuk cetak ulang. Tidak ada temuan Critical.

**Jumlah temuan: 9** (2 High, 3 Medium, 4 Low).

---

## 2. Scope & metode

- **Metode:** inspeksi statis (`read`, `grep`, `glob`) terhadap `src/**`, `prisma/schema.prisma`, dan `next.config.ts`. Verifikasi cepat dilakukan untuk menutup gap yang disebutkan sesi audit sebelumnya.
- **Tidak dilakukan:** `npm test`, smoke test, `tsc`, atau eksekusi aplikasi. Tidak ada pengujian dinamis/runtime; semua temuan berbasis kode.
- **Keterbatasan (dinyatakan jujur):** dari ~43 route API yang terinventarisasi, hanya sebagian yang dibaca mendalam (auth, sync, sales/print-count/void/payments, settings, sebagian reports/users/receivables/customers). Serializer dan layanan inti (`sync`, `sale`, `audit`, `stock`, `settings`, `user`, `product`, `customer`, `purchase`) dibaca pada titik-titik relevan, bukan seluruh baris. UI/komponen klien tidak diaudit mendalam, kecuali yang terkait sync queue.
- Status pada tabel: **Terkonfirmasi** = dibuktikan langsung dari kode; **Perlu verifikasi lanjutan** = indikasi kuat tetapi belum ditelusuri sampai akhir (mis. masih ada jalur alternatif yang belum dibaca).

---

## 3. Tabel temuan

| ID | Severity | Judul | Lokasi | Dampak | Bukti | Rekomendasi | Status |
|---|---|---|---|---|---|---|---|
| **SYNC-01** | **High** | Replay/idempotensi batch sync rentan race condition | `src/lib/services/sync.ts:110-129, 304-350`; `src/app/api/sync/transactions/route.ts:8-10`; `prisma/schema.prisma:356` (model `AuditLog`, tanpa unique pada `entityId`) | Dua request dengan `batchId` sama yang masuk bersamaan dapat lolos pemeriksaan `findBatch()` sebelum baris audit ditulis. Transaksi/offline entry bisa diproses dua kali → duplikasi penjualan, piutang, dan pergerakan stok; `replayed: true` tidak dapat diandalkan. Lebih parah karena `audit()` menelan error (lihat OBS-01): jika insert audit gagal, idempotensi hilang total untuk batch tersebut. | `const replay = await findBatch(input.batchId)` dilakukan sebelum loop;`tulis audit terjadi setelah seluruh item selesai`: `await audit({ action: "SYNC_BATCH_RECEIVED", entityId: input.batchId, ... })`.`findBatch()` membaca `auditLog.findFirst(...)` biasa, bukan unique/lock. Tidak ada `@@unique` yang melibatkan `batchId`. **PoC aman (staging):** kirim dua POST identik dengan `batchId` yang sama secara bersamaan (dua tab) berisi satu item dengan `localId`/`code` berbeda, lalu bandingkan jumlah baris `Sale` yang terbentuk dengan hasil `replayed`. | Buat tabel `SyncBatch` dengan `batchId @unique` (atau `@@unique([batchId, actorId])`), klaim batch dengan insert atomik/unique violation sebelum memproses item, lalu update status di transaksi yang sama dengan `createSale`. Simpan hasil batch di tabel tersebut, bukan di JSON `AuditLog`. Tutup celah OBS-01 dengan menggagalkan request bila audit idempotensi gagal ditulis. | Terkonfirmasi |
| **SYNC-02** | **High** | Transaksi offline dengan stok negatif tetap di-commit | `src/lib/services/sync.ts:171-202`; `src/lib/services/sale.ts:560`; `src/lib/services/stock.ts:45` | Offline sale menurunkan stok di bawah nol; transaksi tetap tersimpan dan hanya dikembalikan sebagai `conflict` + audit `STOCK_NEGATIVE_FROM_OFFLINE`. Riwayat stok dan laporan nilai stok menjadi tidak akurat; kasir/offline bisa "menjual" barang yang tidak ada. | `createSale({ ..., allowNegativeStock: true })` lalu `const negative = created.stock.find(s => s.stockBase < 0)` → `return conflict(...)` **setelah** commit. `stock.ts` secara eksplisit melewati penjaga `if (!args.allowNegative && qtyDelta < 0)`. **PoC aman (staging):** buat stok 1 unit, sync satu batch berisi 2 penjualan offline untuk produk itu; amati baris sale keduanya tetap ada dengan `stockBase < 0`. | Validasi stok tersedia sebelum commit (dalam transaksi yang sama), tolak item dengan `STOCK_INSUFFICIENT` tanpa membuat sale, atau pisahkan menjadi permintaan/restock yang disetujui owner. Jika bisnis mengharuskan pencatatan, simpan sebagai `PENDING_REVIEW` yang tidak mempengaruhi stok/laporan sampai disetujui. | Terkonfirmasi |
| **AUTH-01** | **Medium** | Tidak ada rate limiting / login lockout | `src/lib/services/auth.ts:64-93` (`loginFailed`), tidak ada middleware rate limiter pada route auth | Serangan brute-force/credential stuffing terhadap akun kasir/owner tidak dibatasi. Karena error login generik, penyerang tidak mendapat oracle, tetapi tetap bisa mencoba kata sandi tanpa batas. | `grep` pada `src/**` tidak menemukan `rateLimit`, `throttle`, `lockout`, atau penghitung attempt untuk login; satu-satunya `attempts` adalah retry antrean sync di `src/hooks/useSyncQueue.ts`. `loginFailed()` hanya menulis audit. | Tambahkan rate limit per IP + per username (mis. 5 gagal / 15 menit) dengan backoff dan lockout sementara, simpan penghitung di store bersama (Redis/DB), bukan memori proses. Beri `Retry-After` dan audit `LOGIN_RATE_LIMITED`. | Terkonfirmasi |
| **AUDIT-01** | **Medium** | Cakupan audit untuk aksi sensitif perlu verifikasi lanjutan; detail audit tidak ada bukti anti-tamper | `src/lib/services/audit.ts:60-90`; pemanggilan tersebar di `product.ts:435`, `customer.ts:291`, `stock.ts:301`, `purchase.ts:219,322`, `settings.ts:91`, `user.ts:81,119,143`, `sale.ts:981` | Verifikasi cepat **menemukan pemanggilan** untuk hampir semua aksi yang sebelumnya dicurigai kosong (`PRICE_TIER_CHANGED`, `CUSTOMER_PRICE_CHANGED`, `STOCK_ADJUSTED`, `PURCHASE_RECEIVED`, `RECEIPT_RECEIVED`, `USER_*`, `SETTINGS_CHANGED`). Risiko residu: audit hanya append-only biasa — tanpa hash chain/tanda tangan, actor dengan akses DB dapat mengubah/menghapus baris; detail dipotong pada 4 KB sehingga bukti bisa hilang. | `serializeDetail()` memotong JSON melebihi `MAX_DETAIL`; `audit()` hanya `db.auditLog.create(...)`. Belum diverifikasi apakah semua jalur alternatif (mis. pembelianvia sync/import, opname massal) memanggil aksi yang sama — oleh karena itu statusnya bukan "selesai". | Tambahkan hash rantai (`prevHash`/`hash`) atau tanda tangan server pada baris audit, serta webhook/alert untuk `ACCESS_DENIED`, `USER_ROLE_CHANGED`, `SETTINGS_CHANGED`. Lanjutkan verifikasi jalur sync/import untuk `PURCHASE_RECEIVED` dan `STOCK_ADJUSTED`. | Perlu verifikasi lanjutan |
| **SCOPE-01** | **Low** | Semantik izin `sync/status` dan `settings.GET` longgar | `src/app/api/sync/status/route.ts:9-11`; `src/lib/services/sync.ts:353-358`; `src/app/api/settings/route.ts:8` | `sync/status` hanya memakai `product.view`, bukan izin sync; KASIR yang tahu `batchId` orang lain ditolak di service, tetapi OWNER/ADMIN bisa membaca detail batch siapa pun (mungkin disengaja). `GET /api/settings` terbuka untuk semua role: perlu dipastikan tidak mengembalikan konfigurasi sensitif (mis. secret, info internal). | `guard({ permission: "product.view" }, ...)` pada endpoint status batch; `guard({}, async () => ok(await getSettings()))`. Pemeriksaan KASIR ada di `syncStatus()` (`row.actorId !== session.userId`), sehingga bukan IDOR terbuka untuk KASIR. | Dokumentasikan ekspektasi akses lintas-actor untuk OWNER/ADMIN; pertimbangkan izin khusus `sync.view` dan audit `SYNC_STATUS_VIEWED`. Untuk settings GET, kembalikan hanya field publik yang dibutuhkan klien. | Perlu verifikasi lanjutan |
| **PRINT-01** | **Low** (turun dari Medium setelah verifikasi) | Cetak ulang tidak memiliki jejak audit; cek scope sudah ada | `src/lib/services/sale.ts:194-198, 1001-1019`; `src/app/api/sales/[id]/print-count/route.ts:8-13` | Kecurigaan awal "kasir bisa menaikkan `printCount` transaksi orang lain" **tidak terkonfirmasi**: `incrementPrintCount()` memanggil `assertScope()` yang memblokir KASIR lintas-user. Risiko residu: tidak ada audit saat watermark berubah, sehingga cetak ulang (mis. untuk duplikasi faktur) tidak dapat ditelusuri; OWNER/ADMIN dapat menaikkan counter transaksi mana pun. | `assertScope(session, sale.createdBy, "transaksi")` sebelum `tx.sale.update({ printCount: { increment: 1 } })`; route menggunakan `guard({ permission: ["sale.view", "sale.view.self"] })`. Tidak ada `audit(...)` dalam fungsi tersebut. | Tambahkan `PRINT_COUNT_INCREMENTED` ke enum aksi audit dan panggil `audit()` setelah update. Pertahankan `assertScope()` dan uji regresi untuk KASIR lintas-actor. | Terkonfirmasi |
| **OBS-01** | **Low** | `audit()` menelan error sehingga kegagalan logging tidak terlihat | `src/lib/services/audit.ts:71-89` | Jika penulisan log gagal (DB down, detail invalid), request bisnis tetap sukses tanpa indikator. Ini memperparah SYNC-01 (idempotensi hilang tanpa jejak) dan melemahkan investigasi insiden. | `catch (e) { console.error("[audit] gagal menulis log:", e); }` hanya mencetak ke konsol; caller tidak menerima sinyal. | Untuk aksi keamanan kritis (sync batch, access denied, perubahan role/settings), gunakan `auditStrict()` yang melempar error/rollback, atau minimal kirim metrik/alert saat catch terjadi. | Terkonfirmasi |
| **AUTH-02** | **Low** | CSRF hanya bergantung pada `SameSite=Lax`, tanpa token/origin check | `src/lib/api/client.ts:49` (`credentials: "same-origin"`); cookie sesi di `src/lib/services/auth.ts`; tidak ada token CSRF di `src/**` | `SameSite=Lax` mencegah mayoritas POST lintas-site, tetapi tidak menutup celah pada browser lama, subdomain yang tidak tepercaya, atau skenario top-level GET yang memicu state change. Package JSON-only API mengurangi dampak, namun endpoint sync/print menerima POST. | Tidak ditemukan validasi header `Origin`/`Sec-Fetch-Site` atau token CSRF pada route mutasi. Cookie sudah `HttpOnly` + `SameSite=Lax` + `Secure` di produksi (kontrol baik), sehingga risiko diturunkan ke Low. | Tambahkan middleware yang menolak POST/PATCH/PUT/DELETE bila `Origin` tidak sama dengan host aplikasi; atau token CSRF untuk mutasi state. Pastikan `Secure` hanya aktif di HTTPS produksi. | Terkonfirmasi |
| **CONFIG-01** | **Low** | Security headers dasar ada, tetapi CSP/HSTS belum ada | `next.config.ts:5-15` | Sudah ada `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`. Tidak ada `Content-Security-Policy` dan `Strict-Transport-Security`; aplikasi PWA/SW memang sengaja tanpa CSP ketat, sehingga risiko XSS residual lebih tinggi bila ada HTML yang tidak terescaping. Tidak ada CORS wildcard yang terlihat. | `headers: async () => [...]` hanya berisi tiga header di atas; tidak ada konfigurasi CORS di `next.config.ts`. | Tambahkan `Strict-Transport-Security: max-age=31536000; includeSubDomains` (di balik terminasi TLS) dan CSP bertahap berbasis nonce/permit SW. Pastikan tidak ada `Access-Control-Allow-Origin: *` pada proxy/ingress. | Terkonfirmasi |

---

## 4. Kontrol yang sudah baik

- **RBAC:** `src/lib/permissions.ts` memisahkan OWNER/ADMIN/KASIR dengan benar. ADMIN tidak memiliki `cost.view`, `report.profit`, `user.manage`, `settings.manage`, `audit.view`; KASIR hanya `sale.create`, `sale.view.self`, `product.view`, `stock.view`, `customer.view.transaction`, `report.sales.self`.
- **Guard berlapis:** `src/lib/api/guard.ts` bersifat *default deny*, melakukan verifikasi sesi lapis 2 (tabel session, `revokedAt`, `expiresAt`, user aktif) dan mencatat `ACCESS_DENIED`; `middleware.ts` melakukan verifikasi HMAC + expiry tanpa DB.
- **Pemisahan data sensitif (serializer):** `src/lib/serialize/select.ts` memisahkan `productBaseSelect` vs `productOwnerSelect` (`costPrice`, `lastCostPrice`, `supplierId` hanya owner), `saleItemOwnerSelect`, `purchaseItemOwnerSelect`. Serializer product/sale/purchase hanya menyertakan field rahasia untuk OWNER. `updateProduct` menolak `costPrice` dari non-owner dengan audit `COST_ACCESS_DENIED`.
- **Session & auth:** cookie `sid` = `base64url(token).exp.hmac`, HMAC SHA-256, perbandingan constant-time; bcryptjs 10; error login generik; logout melakukan revoke; cookie `HttpOnly`, `SameSite=Lax`, `Secure` di produksi.
- **Audit dasar:** append-only dan sudah mencatat `LOGIN_*`, `SALE_CREATED`, `SALE_VOIDED`, `ACCESS_DENIED`, `PROFIT_REPORT_VIEWED`, `SYNC_BATCH_RECEIVED`, `STOCK_NEGATIVE_FROM_OFFLINE`, `COST_ACCESS_DENIED`, serta (terverifikasi) `PRICE_TIER_CHANGED`, `CUSTOMER_PRICE_CHANGED`, `STOCK_ADJUSTED`, `PURCHASE_RECEIVED`, `RECEIPT_RECEIVED`, `USER_*`, `SETTINGS_CHANGED`.
- **Validasi & query:** Zod terpusat di boundary API (`src/lib/api/validate.ts`), Prisma ORM tanpa raw query yang terlihat, error generik `INTERNAL` untuk menghindari kebocoran detail, dan tidak ada endpoint upload yang ditemukan.
- **Scope kasir:** `assertScope()` pada transaksi dan `syncStatus()` memblokir akses lintas-user untuk KASIR.

---

## 5. Daftar prioritas tindakan

**P0 — sebelum produksi**
1. **SYNC-01:** tabel `SyncBatch` dengan `batchId @unique` + klaim atomik sebelum proses item; pindahkan idempotensi keluar dari JSON `AuditLog` dan wajibkan keberhasilan tulis (bukan di-swallow).
2. **SYNC-02:** jangan commit sale saat stok kurang; validasi stok dalam transaksi yang sama, tolak atau pendingkan item.
3. **AUTH-01:** rate limit + lockout login per IP/username dengan `Retry-After` dan alert.

**P1 — segera**
4. **AUDIT-01:** hash chain/tanda tangan audit + alert untuk aksi sensitif; lanjutkan verifikasi jalur sync/import untuk `PURCHASE_RECEIVED`/`STOCK_ADJUSTED`.
5. **OBS-01:** `auditStrict()` untuk event keamanan kritis agar kegagalan logging tidak diam-diam diterima.
6. **PRINT-01:** audit `PRINT_COUNT_INCREMENTED` dan uji regresi scope kasir.

**P2 — berikutnya**
7. **AUTH-02:** validasi `Origin`/`Sec-Fetch-Site` atau token CSRF untuk mutasi.
8. **SCOPE-01:** izin `sync.view` eksplisit dan filter field publik pada `GET /api/settings`.
9. **CONFIG-01:** HSTS + CSP bertahap; pastikan tidak ada CORS wildcard di ingress.

---

## 6. Lampiran — checklist area

**Sudah dibaca / diverifikasi dalam audit ini:**
- `src/lib/api/guard.ts`, `middleware.ts`, `permissions.ts`, `validate.ts` (sebagian), `client.ts`
- `src/lib/services/auth.ts`, `audit.ts`, `sync.ts`, `sale.ts` (bagian inti + print count), `stock.ts` (bagian inti), `settings.ts`, `user.ts`, `product.ts`, `customer.ts`, `purchase.ts` (titik audit)
- `src/lib/serialize/select.ts` dan serializer terkait
- Route: `auth/login|logout|me`, `sync/transactions`, `sync/status`, `sales/[id]/print-count`, `settings`; sebagian reports/users/receivables/customers
- `next.config.ts`, `prisma/schema.prisma` (model `AuditLog`, constraint unik), `prisma/seed.ts` (sebutan), `src/hooks/useSyncQueue.ts`, `src/app/cetak/**` (sebutan watermark)

**Belum dibaca mendalam / perlu tindak lanjut:**
- Mayoritas route API lainnya (total ~43; termasuk detail products, suppliers, stock movements, audit-logs, top-products, reports lain, customers prices/receivables)
- Implementasi penuh `sync/master` dan konsistensi serializer pada reports/stock movements/purchase detail
- Seluruh komponen klien dan logika IndexedDB (`src/hooks/idb.ts`) secara mendalam
- Konfigurasi deployment/ingress (TLS, CORS aktual, rate limit di reverse proxy)
- Pengujian dinamis: tidak ada test/smoke/tsc yang dijalankan dalam audit ini

---

*Laporan ini hanya audit. Tidak ada file kode aplikasi yang diubah.*

---

## Status Remediasi (30 Nov 2026)

Bagian ini adalah catatan tindak lanjut, bukan revisi temuan. Daftar **9 temuan (2 High, 3 Medium, 4 Low)** dan seluruh deskripsi di bagian 2–3 sengaja dipertahankan apa adanya sebagai kondisi per 29 Nov 2026. Label `REV-01`–`REV-04` hanya dipakai untuk merujuk 4 temuan review lanjutan dan **bukan** penambahan jumlah temuan audit asli.

**Kesimpulan:** ketiga blocker P0 — **SYNC-01, SYNC-02, dan AUTH-01** — dinyatakan **Tertutup**, bukan sekadar "diperbaiki". Keempat temuan dari review keamanan lanjutan juga **Tertutup**.

| ID temuan | Status | Bukti perbaikan | Verifikasi |
| --- | --- | --- | --- |
| **SYNC-01** (High, P0) | **Tertutup** | `SyncBatch.batchId @unique`; klaim batch secara atomik lewat `create` + penanganan P2002 sebagai replay; `replayCount` dan hasil inkremental; replay hanya mengembalikan hasil lengkap `COMPLETED` (`PROCESSING` ditunggu maks ~3 detik lalu `SYNC_IN_PROGRESS` 409); `actorId` diperiksa sehingga KASIR yang mereplay batch OWNER mendapat `SCOPE_DENIED` 403. | `npx tsc --noEmit` exit 0; `npm test` 10 file / 132 test lolos; smoke HTTP: replay `replayed: true` + `replayCount: 1`, kasir replay batch owner → 403 `SCOPE_DENIED`, stok dan sale tidak berubah. |
| **SYNC-02** (High, P0) | **Tertutup** | Tidak ada lagi `allowNegativeStock`; saat stok kurang, sale + `StockMovement` + `Payment` di-rollback di dalam `withTx`, dan hasil sync menjadi `conflict / STOCK_INSUFFICIENT`. | `npx tsc --noEmit` exit 0; `npm test` 10 file / 132 test lolos; smoke HTTP menunjukkan stok dan sale tidak berubah ketika stok kurang; data smoke dibersihkan. |
| **AUTH-01** (Medium, P0) | **Tertutup** | `LoginThrottle` persisten: 5 failures / 15 menit → `RATE_LIMITED` 429 + `Retry-After`, audit `LOGIN_RATE_LIMITED`, reset saat login sukses; counter atomik `ON CONFLICT DO UPDATE`; lock global `user:<username>` dan pasangan `(ip, username)`. | Smoke HTTP: 5x login salah → ke-6 429 dengan `Retry-After: 900`; 7 login paralel → `failures=7` dan lock; rotasi `X-Forwarded-For` tetap 429; login owner/kasir 200; `npx tsc --noEmit` exit 0; `npm test` 10 file / 132 test lolos. |
| **REV-01** — IP spoof via header proxy (review lanjutan) | **Tertutup** | `x-forwarded-for` / `x-real-ip` hanya dipercaya bila `TRUST_PROXY=1` atau `"true"`; selain itu IP dicatat sebagai `unknown`. | Smoke HTTP: rotasi nilai `X-Forwarded-For` tidak menurunkan penghitung throttle (tetap 429). |
| **REV-02** — throttle race (review lanjutan) | **Tertutup** | Counter diperbarui atomik dengan `ON CONFLICT DO UPDATE`, dibarengi lock global `user:<username>` dan `(ip, username)`. | Smoke HTTP: 7 login paralel menghasilkan `failures=7` dan lock, bukan tujuh counter terpisah. |
| **REV-03** — replay parsial (review lanjutan) | **Tertutup** | Replay hanya mengembalikan hasil lengkap berstatus `COMPLETED`; `PROCESSING` ditunggu maks ~3 detik lalu ditolak dengan `SYNC_IN_PROGRESS` 409; hasil dikembalikan inkremental. | Smoke HTTP: replay menghasilkan `replayed: true` dan `replayCount: 1`; `npx tsc --noEmit` exit 0; `npm test` 10 file / 132 test lolos. |
| **REV-04** — scope replay lintas-actor (review lanjutan) | **Tertutup** | Pemeriksaan `actorId` pada jalur replay menolak KASIR yang mereplay batch milik OWNER dengan `SCOPE_DENIED` 403. | Smoke HTTP: kasir mereplay batch owner → 403 `SCOPE_DENIED`; stok dan sale tidak berubah. |

### Verifikasi bersama

- `npx tsc --noEmit`: exit 0.
- `npm test`: 10 file / 132 test lolos.
- Smoke HTTP: 5x login salah → ke-6 `429 RATE_LIMITED` + `Retry-After: 900`; 7 login paralel → `failures=7` dan lock; XFF diputar tetap 429; login owner/kasir 200; replay sync `replayed: true` + `replayCount: 1`; kasir replay batch owner → `403 SCOPE_DENIED`; stok dan sale tidak berubah.
- Data smoke dibersihkan setelah verifikasi.

---

## Remediasi Backup (Disetujui 30 Nov 2026)

Bagian ini mencatat paket **"default aman"** yang disetujui Owner untuk jalur backup. Ini adalah **tindak lanjut**, bukan revisi temuan di bagian 1–3 dan bukan perluasan daftar 9 temuan audit asli. Implementasi sudah final dan diverifikasi ulang oleh security pada **30 Nov 2026**: **Code-ready: YES** untuk BAK-01–BAK-09. **Production-ready: NO** — BAK-10 **sebagian** per 5 Des 2026: cron terpasang, drill RPO/RTO LULUS, offsite aktif, dan field `[isi Owner]` sudah terisi; sisa notifikasi eksternal serta allowlist origin. BAK-10 tetap bukan defect kode. Dokumentasi target ada di [docs/BACKUP-PLAN.md](./docs/BACKUP-PLAN.md) dan [docs/BACKUP-KEY-RUNBOOK.md](./docs/BACKUP-KEY-RUNBOOK.md).

**Status:** BAK-01–BAK-09 **Tertutup — diverifikasi security 30 Nov 2026**; BAK-10 **SEBAGIAN (drill LULUS; notifikasi & allowlist belum)**. Verifikasi awal 30 Nov 2026 meninjau kode final dan perilaku kontrak; verifikasi itu tidak menjalankan build produksi, cron, prune, promote, maupun drill produksi — sejak itu cron terpasang dan drill RPO/RTO LULUS pada 5 Des 2026.

**Catatan angka test:** angka `132 test` pada bagian riwayat [Status Remediasi (30 Nov 2026)](#status-remediasi-30-nov-2026) adalah baseline historis saat verifikasi P0/REV dan sengaja dipertahankan apa adanya. Status terkini: **203/203 test (20 file), stabil 2 run berturut pada 30 Nov 2026**, termasuk cakupan backup dan remediasi P1.

| ID | Blocker yang sedang diperbaiki | Perilaku target (kontrak) | Bukti verifikasi security (30 Nov 2026) | Status |
|---|---|---|---|---|
| **BAK-01** | Paparan plaintext pada artefak final dan jalur rollback | Symlink `latest.db.gz.age` / `previous.db.gz.age` serta targetnya **ciphertext**; rollback promosi memakai `previous/pre-restore-*.db.gz.age` (**ciphertext**), bukan `.db` plaintext. Tidak ada `.db`/`.gz` plaintext di direktori backup final, cloud, flashdisk, maupun symlink. | Symlink dan targetnya ciphertext; rollback dari `previous/pre-restore-*.db.gz.age` (ciphertext); healthcheck melaporkan `plaintext_final=0`. | **Tertutup — diverifikasi security 30 Nov 2026** |
| **BAK-02** | Sidecar checksum tidak dibuat/diverifikasi | Sidecar `.sha256` format `<hash>  <basename>` dibuat dan diverifikasi (`sha256sum -c`) sebelum dekripsi/promosi, serta dicocokkan dengan `ciphertextSha256` di manifest. | Sidecar `.sha256` wajib dibuat dan diverifikasi sebelum dekripsi/promosi; hash dicocokkan dengan `ciphertextSha256` di manifest. | **Tertutup — diverifikasi security 30 Nov 2026** |
| **BAK-03** | Offsite tidak dibaca kembali | Cloud di-readback dengan `rclone cat` / `rclone check` dan hash dibandingkan. `RCLONE_CONFIG` default `/etc/pos/rclone.conf`, override via `BACKUP_RCLONE_CONFIG`. | Readback `rclone cat`/`rclone check`: hash dan ukuran ciphertext cloud dibandingkan dengan manifest; healthcheck mencatat `offsite_readback=ok`. | **Tertutup — diverifikasi security 30 Nov 2026** |
| **BAK-04** | Snapshot kosong/terpotong bisa dianggap sukses | Guard failure bila ukuran ciphertext < 2048 byte **atau** `rowCounts.Product`/`Sale`/`Customer` semuanya 0. | Guard menolak ciphertext < 2048 byte dan `Product`/`Sale`/`Customer` semua 0 sebelum publish. | **Tertutup — diverifikasi security 30 Nov 2026** |
| **BAK-05** | Promosi bisa terjadi tanpa kondisi aman | `--promote` wajib disertai `--yes` **dan** `--service-stopped`; keduanya harus ada. | Promosi ditolak tanpa `--promote --yes --service-stopped` (keduanya wajib); pre-restore dibuat sebagai ciphertext. | **Tertutup — diverifikasi security 30 Nov 2026** |
| **BAK-06** | Sisa plaintext/artefak di `.tmp` | Cleanup `.tmp` saat sukses **dan** gagal (`trap EXIT`); sweeper artefak stale > 24 jam. | Cleanup `.tmp` via `trap EXIT` saat sukses dan gagal; sweeper memakai `mtime` artefak untuk ambang stale > 24 jam. | **Tertutup — diverifikasi security 30 Nov 2026** |
| **BAK-07** | Prune berjalan pada status basi | Prune hanya bila `lastSuccessAt` < 25 jam; override `BACKUP_MAX_STATUS_AGE_HOURS`. Jangan prune bila ambang terlampaui. | Guard menolak prune bila `lastSuccessAt` ≥ 25 jam (override `BACKUP_MAX_STATUS_AGE_HOURS`); status basi tidak diproses. | **Tertutup — diverifikasi security 30 Nov 2026** |
| **BAK-08** | Tidak ada pemeriksaan kesehatan otomatis yang jelas | Script baru `npm run backup:healthcheck` (exit 0/1): cek kesegaran, integritas, offsite, symlink, sidecar, dan absence plaintext. **Belum ada notifikasi eksternal.** | Healthcheck exit 0/1 mencakup kesegaran, integritas, readback offsite, symlink, sidecar, dan `plaintext_final=0`. Notifikasi eksternal belum ada (lihat BAK-10). | **Tertutup — diverifikasi security 30 Nov 2026** |
| **BAK-09** | Manajemen identity `age` belum terkonsolidasi | Identity hanya dari env proses/password manager, tidak dari repo atau `.env`; salinan utama + 1 cadangan Owner dengan nama/lokasi `[isi Owner]` menunggu approval; emergency decrypt, rotasi, dan uji akses bulanan documented di runbook. | Identity hanya path env/password manager, file `0600` sementara (bukan literal kunci); emergency decrypt, rotasi, dan uji akses bulanan tersedia di runbook. Field `[isi Owner]`/path/kredensial menyusul di BAK-10. | **Tertutup — diverifikasi security 30 Nov 2026** |
| **BAK-10** | Jadwal backup, bukti pemulihan, dan dependensi operasional tersisa | Cron hourly 08:00–20:00 WIB (`CRON_TZ=Asia/Jakarta`) berjalan dan RPO ≤ 1 jam / RTO ≤ 30 menit dibuktikan dengan drill terukur; offsite di-readback (bukan sekadar upload); field `[isi Owner]` terisi. Sisa kontrak: notifikasi eksternal dan allowlist origin aktif di produksi. | **Cron TERPASANG via crontab user** (bukan `/etc/cron.d`, host tanpa sudo): `0 8-20 * * *` backup hourly + `30 20 * * *` healthcheck lewat wrapper `/home/ferrymorrisey/.local/bin/` (template `deploy/pos-backup.cron` bukan mekanisme aktif). **Drill RPO/RTO LULUS terukur 5 Des 2026**: backup 1,11 s; restore 1,06 s; gabungan ~2,17 s ≤ 1800 s (laporan `/home/ferrymorrisey/pos-backups/drill-report.txt`; ciphertext 28086 byte). **Offsite Google Drive AKTIF** dengan readback hash identik (healthcheck sha256; kecocokan md5 juga pernah diverifikasi manual) dan healthcheck `PASS … offsite_readback=ok plaintext_final=0`. Flashdisk terpasang & terverifikasi di `/media/ferrymorrisey/786B-E7BB/pos`. **`[isi Owner]` terisi** (Ferry Morrissey / Bitwarden / flashdisk fisik, 5 Des 2026). **Sisa:** notifikasi eksternal (ditunda Owner); crontab di luar jam operasional 20:00–08:00 (menunggu Owner, jeda bisa ~12 jam); `APP_ORIGIN`/`ALLOWED_ORIGINS` kosong. Ini bukan defect kode. | **SEBAGIAN (drill LULUS; notifikasi & allowlist belum)** |

BAK-10 adalah blocker operasional, bukan defect kode; ETA dan pemenuhannya bergantung pada Owner. Status BAK-01–BAK-09 tidak bergantung pada penyelesaian BAK-10.

### Yang masih terbuka / di luar cakupan verifikasi kode

- Eksekusi build produksi, cron, prune, dan promote tidak dijalankan dalam verifikasi ini; tidak ada klaim produksi siap.
- Drill RPO/RTO **LULUS terukur** pada 5 Des 2026: backup 1,11 s; restore 1,06 s; gabungan ~2,17 s ≤ 1800 s (laporan `/home/ferrymorrisey/pos-backups/drill-report.txt`); RPO ≤ 1 jam dan RTO ≤ 30 menit tetap target. Sisa: drill bulanan berikutnya belum dijadwalkan.
- Penghubungan notifikasi eksternal menunggu Owner (BAK-10).
- Field `[isi Owner]` sudah terisi (Ferry Morrissey / Bitwarden / flashdisk fisik, 5 Des 2026) dan credential offsite sudah ada (rclone config user; offsite Google Drive aktif). Sisa: bukti uji akses/rotasi kunci cadangan bulanan belum ada; `APP_ORIGIN`/`ALLOWED_ORIGINS` kosong.

Drill RPO/RTO sudah **LULUS** pada 5 Des 2026; sisa penutupan BAK-10 = notifikasi eksternal + allowlist origin (`APP_ORIGIN`/`ALLOWED_ORIGINS`), yang menunggu Owner. Verifikasi kode BAK-01–BAK-09 tidak bergantung pada item-item tersebut.

---

## Remediasi P1 (30 Nov 2026)

Bagian ini adalah catatan tindak lanjut P1, **bukan revisi** temuan di bagian 1–3. Daftar **9 temuan (2 High, 3 Medium, 4 Low)** dan seluruh deskripsi di bagian 2–3 sengaja dipertahankan apa adanya sebagai kondisi per 29 Nov 2026.

**Hasil security review final P1: PASS. Code-ready: YES. Production-ready: NO** — blocker yang tersisa bersifat operasional, bukan defect kode.

| ID | Status | Bukti | Verifikasi |
| --- | --- | --- | --- |
| **AUDIT-01** | Tertutup — diverifikasi security 30 Nov 2026 | Seal HMAC-SHA256 disimpan sebagai envelope `__seal` (`v: 1`, `prevHash`, `hash`) di kolom `detail`; `verifyAuditRow()` mencocokkan hash kanonik dan rantai, dengan `GENESIS_HASH` sebagai awal rantai. Alert konsol untuk `ACCESS_DENIED`, `USER_ROLE_CHANGED`, dan `SETTINGS_CHANGED`. | `tests/security/audit-chain.test.ts`: rantai valid, deteksi `hash-mismatch` dan `chain-mismatch`, baris legacy tetap terbaca; verifier `scripts/verify-audit.ts` tidak mencetak detail/secret. `npx tsc --noEmit` exit 0. |
| **OBS-01** | Tertutup — diverifikasi security 30 Nov 2026 | `auditStrict()` melempar `AppError("INTERNAL")` tanpa membocorkan secret/detail; `auditStrictInTx()` menulis audit dalam transaksi caller yang sama (tanpa transaksi bersarang). Jalur kritis memakainya: `USER_ROLE_CHANGED` di `user.ts` dan `SETTINGS_CHANGED` di `settings.ts`. | `tests/security/audit-strict.test.ts` dan `tests/security/audit-rollback.test.ts`: gagal insert → `INTERNAL`, perubahan role/settings ikut rollback memakai transaksi Prisma/SQLite yang sebenarnya. |
| **PRINT-01** | Tertutup — diverifikasi security 30 Nov 2026 | Aksi `PRINT_COUNT_INCREMENTED` ditulis setelah `printCount` naik, dengan detail `before`/`after`; `assertScope()` pada `incrementPrintCount()` tetap memblokir KASIR lintas-user. | `tests/security/print-count-audit.test.ts`: route cetak asli + cookie sesi asli menghasilkan satu baris audit per kenaikan dan kasir lintas-actor tetap ditolak. |
| **SCOPE-01** | Tertutup — diverifikasi security 30 Nov 2026 | `syncStatus()` memakai `assertReplayScope()` dan mencatat `SYNC_STATUS_VIEWED` dengan `viewerRole` serta `batchOwnerId`; akses lintas-actor OWNER/ADMIN sengaja diizinkan dan diaudit. Audit role/settings dipindah ke `auditStrictInTx()` sehingga rollback ketat saat logging gagal. | `tests/security/scope-audit.test.ts` dan `tests/security/audit-rollback.test.ts`: KASIR yang mengambil batch orang lain ditolak `SCOPE_DENIED`, pembacaan OWNER/ADMIN tercatat, rollback role/settings terverifikasi. Lihat juga [API.md](./API.md#akses-get-apisyncstatusbatchid). |
| **AUTH-02** | Tertutup — diverifikasi security 30 Nov 2026 | Middleware memeriksa `Origin`/`Sec-Fetch-Site` untuk `POST`/`PATCH`/`PUT`/`DELETE`; allowlist `APP_ORIGIN`/`ALLOWED_ORIGINS` mengalahkan origin turunan request. Tanpa allowlist, fallback membatasi authority (Host/`nextUrl`/entri terakhir `x-forwarded-host`) ke localhost/loopback, RFC1918, link-local, `0.0.0.0` eksak, atau IPv6 lokal. `TRUST_PROXY` hanya `1`/`true`. | Review security ulang **PASS**, **Code-ready: YES**. Smoke HTTP same-local/same-LAN lolos CSRF (`400 VALIDATION_ERROR` karena body kosong); cross-local/cross-LAN/evil/cross-site → `403`. Probe forwarded eksternal dengan `TRUST_PROXY=1` tanpa allowlist → `403`. Unit test 13/13 lulus. |
| **CONFIG-01** | Tertutup — diverifikasi security 30 Nov 2026 | `Strict-Transport-Security: max-age=31536000; includeSubDomains` hanya dikirim saat `NODE_ENV=production`; `Content-Security-Policy-Report-Only` dipakai untuk observasi tanpa `upgrade-insecure-requests`, agar PWA/service worker tetap berfungsi. | `tests/security/headers.test.ts`: tiga header dasar tetap ada, CSP hanya report-only, tidak ada `Access-Control-Allow-Origin: *`. |

### Catatan angka test

npm test: 203/203 test (20 file), stabil 2 run berturut pada 30 Nov 2026; `npx tsc --noEmit` exit 0.

### Risk-acceptance operasional — `AUDIT_SECRET`

`AUDIT_SECRET` **wajib diisi di produksi**. Bila kosong, **tidak ada baris unsealed yang ditulis**; aplikasi mencatat `[audit-alert] AUDIT_SECRET_MISSING_IN_PRODUCTION` dan bisnis tetap berjalan pada jalur `audit()` yang best-effort. Operator tidak boleh mengira audit aktif hanya karena permintaan bisnis berhasil; secret harus disediakan dari password manager sebelum produksi, dan alert tersebut wajib dipantau. Ini adalah risiko operasional yang diterima/dikelola, bukan defect kode.

### Status produksi

Review final P1 **PASS** dan **Code-ready: YES**, tetapi **Production-ready: NO**. Yang masih memblokir bukan kode: `APP_ORIGIN`/`ALLOWED_ORIGINS` yang masih kosong; notifikasi eksternal belum terhubung (ditunda Owner); crontab untuk jam di luar operasional 20:00–08:00 belum ada (menunggu Owner, jeda bisa ~12 jam); serta `client_id` rclone shared yang akan pensiun pada 2026. Status BAK-10: **SEBAGIAN (drill LULUS; notifikasi & allowlist belum)**.

