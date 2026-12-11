# API POS Grosir

Dokumen ini menjelaskan konvensi respons dan inventarisasi route API. Semua path relatif terhadap base URL aplikasi, misalnya `http://localhost:3000`.

## Autentikasi

- `POST /api/auth/login` adalah satu-satunya endpoint publik; login memakai **username**, bukan email.
- Login sukses menetapkan cookie session `sid` dengan atribut `httpOnly` dan `SameSite=Lax`. Kirim cookie ini pada setiap request berikutnya.
- `GET /api/auth/me` mengembalikan pengguna beserta daftar permission aktif; `POST /api/auth/logout` menghapus session.
- Rate limiting login sudah aktif (AUTH-01 tertutup): 5 kegagalan per 15 menit menghasilkan `429 RATE_LIMITED` dengan header `Retry-After`.

## Pemeriksaan origin untuk mutasi

Request `POST`, `PATCH`, `PUT`, dan `DELETE` memeriksa header `Origin` dan `Sec-Fetch-Site` di middleware. `Sec-Fetch-Site: cross-site` atau Origin di luar allowlist ditolak dengan `403 CSRF_ORIGIN_MISMATCH`. Allowlist dikonfigurasi lewat `APP_ORIGIN` dan/atau `ALLOWED_ORIGINS` (dipisah koma atau spasi); produksi tanpa allowlist menampilkan warning sekali per proses. Bila allowlist kosong, fallback hanya menerima authority lokal — Host/`nextUrl`/entri terakhir `x-forwarded-host` dibatasi ke localhost/loopback, RFC1918, link-local, `0.0.0.0` eksak, atau IPv6 lokal. `TRUST_PROXY` hanya dikenal sebagai `1`/`true`; dengan `TRUST_PROXY=1` tanpa allowlist, forwarded eksternal ditolak `403`. Review runtime final **PASS**; rincian smoke ada di [SECURITY-AUDIT.md](./SECURITY-AUDIT.md#remediasi-p1-30-nov-2026).

## Konvensi envelope

Semua respons API memakai envelope yang sama. `meta` (jika ada) berada di **level atas**, bukan di dalam `data`.

Sukses:

```json
{
  "ok": true,
  "data": { "...": "..." },
  "meta": { "...": "..." }
}
```

Gagal:

```json
{
  "ok": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Data tidak valid",
    "fields": { "occurredAt": "format waktu tidak valid (ISO 8601)" }
  }
}
```

Daftar `code` yang dikenal mengikuti kontrak tunggal di [ARCHITECTURE.md](./ARCHITECTURE.md) §3.12 dan `src/lib/api/errors.ts`, antara lain `VALIDATION_ERROR`, `UNAUTHENTICATED`, `INVALID_CREDENTIALS`, `SESSION_EXPIRED`, `PERMISSION_DENIED`, `SCOPE_DENIED`, `NOT_FOUND`, `SKU_TAKEN`, `BARCODE_TAKEN`, `USERNAME_TAKEN`, `MOQ_VIOLATION`, `STOCK_INSUFFICIENT`, `CREDIT_LIMIT_EXCEEDED`, `PAYMENT_EXCEEDS_REMAINING`, `PAYMENT_INSUFFICIENT`, `SALE_NOT_TEMPO`, `ALREADY_EXISTS`, `ALREADY_VOIDED`, `PRICE_RECOMPUTED`, `SYNC_BATCH_INVALID`, `MAINTENANCE_MODE`, dan `INTERNAL`. Perlu diperhatikan: kode yang terdefinisi adalah `UNAUTHENTICATED` (bukan `UNAUTHORIZED`) dan `STOCK_INSUFFICIENT` (bukan `OUT_OF_STOCK`).

`fields` hanya muncul untuk error validasi (skema Zod); kuncinya adalah path field seperti `occurredAt` atau `items.0.qtyUnit`. Untuk body JSON yang tidak bisa diparsing, responsnya memakai `"message": "Body harus berupa JSON valid"` dengan `"fields": { "_": "JSON tidak valid" }`. Contoh di atas memakai pesan yang benar-benar dihasilkan oleh `src/lib/api/validate.ts`.

## Daftar endpoint

Tabel berikut mencakup 43 modul route (`src/app/api/**/route.ts`); satu path dapat mengekspos beberapa method. Role diturunkan dari permission yang diminta tiap handler; "Semua" berarti OWNER, ADMIN, dan KASIR (terautentikasi).

| Method | Path | Role | Deskripsi |
| --- | --- | --- | --- |
| GET | `/api/audit-logs` | OWNER | Membaca audit trail (`audit.view`) |
| GET | `/api/health` | Publik | Health check: `{ok, status, maintenance}` (tanpa sesi, `no-store`) |
| GET, PATCH | `/api/maintenance` | GET: Semua; PATCH: OWNER, MASTER (`maintenance.manage`) | Status & toggle mode pemeliharaan |
| POST | `/api/auth/login` | Publik | Login dengan username dan kata sandi |
| POST | `/api/auth/logout` | Semua | Mengakhiri session |
| GET | `/api/auth/me` | Semua | Pengguna aktif dan permission-nya |
| GET, PUT | `/api/customers/[id]/prices` | GET: Semua; PUT: OWNER, ADMIN | Harga khusus pelanggan |
| GET | `/api/customers/[id]/receivables` | OWNER, ADMIN | Piutang milik satu pelanggan |
| GET, PATCH, DELETE | `/api/customers/[id]` | GET: Semua; PATCH/DELETE: OWNER, ADMIN | Detail dan ubah pelanggan |
| GET, POST | `/api/customers` | GET: Semua; POST: OWNER, ADMIN | Daftar dan buat pelanggan |
| GET | `/api/products/barcode/[code]` | Semua (`product.view`) | Cari produk berdasarkan `barcode`, fallback SKU (case-tolerant) |
| GET, PUT | `/api/products/[id]/prices` | GET: Semua; PUT: OWNER, ADMIN | Harga bertingkat produk |
| GET, PATCH, DELETE | `/api/products/[id]` | GET: Semua; PATCH/DELETE: OWNER, ADMIN | Detail dan ubah produk |
| GET | `/api/products/[id]/stock` | Semua | Stok satu produk |
| GET, POST | `/api/products` | GET: Semua; POST: OWNER, ADMIN | Daftar dan buat produk |
| POST | `/api/products/stock/adjustments` | OWNER, ADMIN | Alias untuk `/api/products/stock/adjust` |
| POST | `/api/products/stock/adjust` | OWNER, ADMIN | Penyesuaian stok (`stock.adjust`) |
| GET | `/api/products/stock/movements` | OWNER, ADMIN | Riwayat pergerakan stok (`stock.in`) |
| GET | `/api/products/stock/report` | Semua | Laporan posisi stok |
| GET | `/api/products/stock/low` | Semua (`stock.view`) | Produk dengan stok di bawah minimum |
| GET, POST | `/api/purchases` | OWNER, ADMIN | Daftar dan buat purchase order |
| GET | `/api/purchases/[id]` | OWNER, ADMIN | Detail purchase order |
| POST | `/api/purchases/[id]/receive` | OWNER, ADMIN | Terima barang dan tambah stok |
| GET | `/api/receivables` | OWNER, ADMIN | Daftar piutang |
| GET | `/api/receivables/summary` | OWNER, ADMIN | Ringkasan piutang |
| GET | `/api/receivables/[id]` | OWNER, ADMIN | Detail piutang satu penjualan |
| GET, POST | `/api/receivables/[id]/payments` | OWNER, ADMIN | Daftar dan catat pembayaran piutang |
| GET | `/api/reports/profit` | OWNER | Laporan laba (`report.profit`) |
| GET | `/api/reports/sales` | OWNER, ADMIN; KASIR: data sendiri | Laporan penjualan |
| GET | `/api/reports/stock` | OWNER, ADMIN | Laporan stok untuk pelaporan |
| GET | `/api/reports/top-products` | OWNER, ADMIN | Produk terlaris |
| GET, POST | `/api/sales` | GET: OWNER, ADMIN; KASIR: data sendiri; POST: Semua | Daftar dan buat penjualan |
| GET | `/api/sales/[id]` | OWNER, ADMIN; KASIR: data sendiri | Detail penjualan |
| POST | `/api/sales/[id]/void` | OWNER, ADMIN | Membatalkan penjualan |
| POST | `/api/sales/[id]/payments` | OWNER, ADMIN | Mencatat pembayaran terkait penjualan |
| POST, PATCH | `/api/sales/[id]/print-count` | Semua (KASIR: data sendiri) | Mencatat jumlah cetak faktur/surat jalan/struk |
| GET, PATCH, PUT | `/api/settings` | GET: Semua; PATCH/PUT: OWNER | Pengaturan aplikasi |
| GET, POST | `/api/suppliers` | GET: Semua; POST: OWNER, ADMIN | Daftar dan buat supplier |
| GET, PATCH, DELETE | `/api/suppliers/[id]` | GET: Semua; PATCH/DELETE: OWNER, ADMIN | Detail dan ubah supplier |
| GET | `/api/sync/master` | Semua | Mengunduh data master untuk perangkat offline |
| GET | `/api/sync/status` | Semua | Status sinkronisasi perangkat |
| POST | `/api/sync/transactions` | Semua | Mengirim batch transaksi offline |
| GET, POST | `/api/units` | GET: Semua; POST: OWNER, ADMIN | Satuan dan konversinya |
| GET, POST | `/api/users` | OWNER | Daftar dan buat pengguna |
| GET, PATCH | `/api/users/[id]` | OWNER | Detail dan ubah pengguna |
| POST | `/api/users/[id]/reset-password` | OWNER | Reset kata sandi pengguna |

> Catatan: `customers/[id]/prices`, `products/[id]/prices`, dan `products/[id]/stock` memakai `[id]` sebagai path parameter. Untuk piutang, ganti `[id]` pada `/api/receivables/[id]/payments` dengan `saleId`.

### `GET /api/products/barcode/[code]`

Lookup produk untuk alur scan kasir. Izin `product.view`, sehingga bisa dipakai OWNER, ADMIN, dan KASIR. Kode di-trim lebih dulu, lalu dicari bertahap:

1. `barcode` persis (barcode unik, jadi pemilik kode menang).
2. Fallback `sku` — cocok persis maupun dalam bentuk UPPERCASE. Ini kompensasi karena SQLite tidak punya `mode: "insensitive"`, sehingga SKU yang diketik dengan kapitalisasi berbeda tetap ditemukan.

Produk nonaktif (`isActive: false`) tidak ikut terambil. Bila tidak ada yang cocok, respons `404` dengan `error.code = "NOT_FOUND"`.

Untuk pemanggil tanpa izin `cost.view` (mis. KASIR), field biaya — `costPrice`, `lastCostPrice`, `unitCost`, `profit`, `margin` — **tidak disertakan**; bentuk produk mengikuti `ProductDto` yang sama dengan endpoint produk lain.

```json
{
  "ok": true,
  "data": {
    "product": {
      "id": "<productId>",
      "sku": "GULA-1KG",
      "barcode": "8991234567890",
      "name": "Gula Pasir 1 kg"
    }
  }
}
```

Field lain mengikuti `ProductDto`. Contoh gagal:

```json
{
  "ok": false,
  "error": { "code": "NOT_FOUND", "message": "Produk tidak ditemukan" }
}
```

### `GET /api/products/stock/low`

Mengembalikan produk yang stoknya di bawah minimum (izin `stock.view`). Field biaya/margin **tidak disertakan**.

```json
{
  "ok": true,
  "data": {
    "items": [
      { "productId": "...", "sku": "...", "name": "...", "stockBase": 0, "minStock": 5, "unit": "pcs", "shortfall": 5 }
    ]
  }
}
```

## Mode pemeliharaan

### `GET /api/maintenance`

- Semua sesi terautentikasi. Non-MASTER hanya menerima `{ "active": true|false }`; MASTER menerima field lengkap `{ active, reason, detail, startedAt, startedBy }`.
- Bila dipanggil dalam allowlist saat maintenance aktif, endpoint ini tetap berjalan agar klien bisa menampilkan/mematikan layar pemeliharaan.

### `PATCH /api/maintenance`

- Permission: `maintenance.manage` (OWNER dan MASTER).
- Body: `{ "active": boolean, "reason"?: string (≤300), "detail"?: string (≤2000) }`. `reason` **wajib** bila `active: true`.
- Toggle dicatat sebagai `MAINTENANCE_ENABLED`, `MAINTENANCE_UPDATED`, atau `MAINTENANCE_DISABLED`; detail audit diredaksi untuk pembaca non-MASTER.

Saat maintenance aktif, setiap request non-allowlist dari aktor non-MASTER menerima:

```json
{ "ok": false, "error": { "code": "MAINTENANCE_MODE", "message": "Sistem dalam pemeliharaan, coba lagi nanti" } }
```

dengan **HTTP 503** dan tanpa alasan/detail. Allowlist: `/api/auth/me`, `/api/auth/logout`, `/api/maintenance`, `/api/health`. MASTER melewati gate ini dan tetap menerima error asli untuk diagnosis.

### `GET /api/health`

Publik (tanpa sesi): `{ "ok": true, "status": "ok", "maintenance": boolean }`, selalu `Cache-Control: no-store`. Dipakai untuk monitoring dan layar pemeliharaan.

## Contoh: login

```http
POST /api/auth/login
Content-Type: application/json
```

```json
{
  "username": "owner",
  "password": "Owner123!"
}
```

Respons sukses (daftar `permissions` berikut hanya contoh; gunakan nilai dari respons aktual):

```json
{
  "ok": true,
  "data": {
    "user": {
      "id": "<uuid>",
      "username": "owner",
      "role": "OWNER",
      "mustChangePassword": true
    },
    "permissions": ["audit.view", "cost.view", "report.profit", "user.manage"]
  }
}
```

Respons menyertakan header `Set-Cookie` untuk `sid` dengan `HttpOnly`. Karena `mustChangePassword: true`, pengguna demo diwajibkan mengganti kata sandi sebelum dipakai normal.

## Contoh: penjualan TEMPO

```http
POST /api/sales
Content-Type: application/json
```

```json
{
  "id": "<uuid>",
  "code": "TRX-20261129-XXXX",
  "occurredAt": "<ISO-8601>",
  "customerId": "<uuid>",
  "paymentType": "TEMPO",
  "items": [
    {
      "productId": "<uuid>",
      "unitCode": "<kode-satuan>",
      "qtyUnit": 2,
      "qtyBase": 24,
      "discount": 0
    }
  ]
}
```

`id` dan `code` dikirim dari klien agar transaksi offline dapat di-identifikasi ulang saat sinkronisasi. `qtyBase` adalah jumlah setelah konversi ke satuan dasar; server menghitung ulang harga dari satuan dan pelanggan yang dipilih.

```json
{
  "ok": true,
  "data": {
    "sale": {
      "id": "<uuid>",
      "code": "TRX-20261129-XXXX",
      "paymentType": "TEMPO"
    },
    "stock": [],
    "priceRecomputed": true
  }
}
```

`priceRecomputed: true` menandakan harga dihitung ulang oleh server, bukan dipercaya dari payload klien. `stock` berisi perubahan stok yang dihasilkan transaksi.

## Contoh: bayar piutang

```http
POST /api/receivables/<saleId>/payments
Content-Type: application/json
```

```json
{
  "id": "<uuid>",
  "amount": 150000,
  "method": "TUNAI",
  "occurredAt": "<ISO-8601>",
  "note": "Pembayaran pertama"
}
```

`method` yang diterima: `TUNAI`, `TRANSFER`, atau `QRIS`. `id`, `occurredAt`, dan `note` opsional.

## Contoh: sinkronisasi transaksi offline

```http
POST /api/sync/transactions
Content-Type: application/json
```

```json
{
  "batchId": "<uuid>",
  "deviceId": "<id-perangkat>",
  "transactions": [
    {
      "localId": "<uuid>",
      "id": "<uuid>",
      "code": "TRX-20261129-0001",
      "occurredAt": "<ISO-8601>",
      "customerId": "<uuid>",
      "paymentType": "TUNAI",
      "items": [
        {
          "productId": "<uuid>",
          "unitCode": "<kode-satuan>",
          "qtyUnit": 1,
          "qtyBase": 12,
          "discount": 0
        }
      ]
    }
  ]
}
```

Respons memakai status per transaksi, bukan satu status untuk seluruh batch:

```json
{
  "ok": true,
  "data": {
    "results": [
      {
        "localId": "<uuid>",
        "status": "created",
        "saleId": "<uuid>",
        "code": "TRX-20261129-0001"
      }
    ]
  }
}
```

Nilai `status` yang mungkin: `created`, `duplicate`, `recomputed`, `conflict`, `rejected`. `saleId` dan `code` hanya hadir jika transaksi berhasil dibuat atau dikenali. Perlu diperhatikan: audit keamanan mencatat risiko replay race (SYNC-01) dan stok negatif yang ter-commit (SYNC-02) pada jalur ini; lihat [SECURITY-AUDIT.md](./SECURITY-AUDIT.md).

### Akses `GET /api/sync/status?batchId=`

Endpoint ini memakai permission `product.view` yang sudah ada; tidak ada permission `sync.view` baru. Hak aks diferensiasi di lapisan scope data:

- **KASIR** hanya dapat melihat batch yang dibuatnya sendiri (`actorId` sama dengan `userId` sesi). Membaca batch milik OWNER/ADMIN atau kasir lain ditolak `403 SCOPE_DENIED` sebelum audit ditulis.
- **OWNER/ADMIN** sengaja diizinkan membaca batch milik actor lain untuk keperluan diagnostik/offline support. Setiap pembacaan mencatat satu baris `SYNC_STATUS_VIEWED` dengan `entityType: "SyncBatch"`, `entityId: <batchId>`, dan detail `{ "viewerRole": "<role>", "batchOwnerId": "<actorId|null>" }`.
- Audit pada endpoint ini memakai `audit()` biasa (best-effort): kegagalan menulis log tidak mengubah respons status. Perubahan role (`USER_ROLE_CHANGED`) dan pengaturan (`SETTINGS_CHANGED`) justru memakai `auditStrictInTx()` di dalam transaksi bisnis, sehingga kegagalan audit meng-rollback perubahan.

## Catatan RBAC

Sumber kebenaran permission ada di `src/lib/permissions.ts`:

| Role | Permission |
| --- | --- |
| OWNER | Seluruh permission, termasuk `cost.view`, `report.profit`, `user.manage`, `settings.manage`, `audit.view` |
| ADMIN | Permission OWNER dikurangi `cost.view`, `report.profit`, `user.manage`, `settings.manage`, `audit.view` |
| KASIR | `sale.create`, `sale.view.self`, `product.view`, `stock.view`, `customer.view.transaction`, `report.sales.self` |
| MASTER | Seluruh permission OWNER **kecuali** `cost.view` dan `report.profit`; memegang `maintenance.manage`, `audit.view`, `user.manage`, `settings.manage` |

KASIR tidak memiliki `sale.view`, melainkan `sale.view.self`, sehingga endpoint penjualan dan laporan hanya mengembalikan data milik kasir tersebut. Endpoint dengan permission ganda seperti `["sale.view", "sale.view.self"]` sengaja melayani OWNER/ADMIN dan KASIR dengan cakupan data berbeda. Admin tidak bisa melihat harga modal/margin, laporan profit, pengguna, pengaturan, atau audit log. MASTER pun tidak bisa melihat data modal/laporan laba, tetapi boleh mengelola pengguna, pengaturan, audit, dan pemeliharaan; hanya MASTER yang dapat membuat/mempromosikan user MASTER, dan MASTER terakhir dilindungi dari penonaktifan.

## Link internal

- [README.md](./README.md) — instalasi dan akun demo
- [ARCHITECTURE.md](./ARCHITECTURE.md) — arsitektur dan jalur upgrade database
- [SECURITY-AUDIT.md](./SECURITY-AUDIT.md) — temuan keamanan
- [CHANGELOG.md](./CHANGELOG.md) — ringkasan rilis
