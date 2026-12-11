# POS Grosir MVP — Dokumen Arsitektur

> Status: DESAIN / KONTRAK (belum ada kode implementasi)
> Target rilis: 2–4 minggu | Budget: hampir nol | 1 lokasi usaha, 3 role
> Stack (fixed): Next.js App Router + TypeScript + Tailwind · Prisma + SQLite · session cookie + bcrypt · PWA offline-first

---

## 0. Ringkasan Arsitektur

### 0.1 Diagram

```mermaid
flowchart TB
  subgraph Client["Browser PWA — Kasir / Admin / Owner"]
    UI["App Router Pages<br/>(server + client components)"]
    SW["Service Worker<br/>cache shell + asset"]
    IDB["IndexedDB<br/>sync_queue + master data cache"]
    UI --> SW
    UI --> IDB
  end

  subgraph Next["Next.js — satu codebase"]
    MW["middleware.ts<br/>coarse guard: cookie valid + JWT decode"]
    API["Route Handlers<br/>app/api/**"]
    RBAC["lib/rbac<br/>requirePermission() per request"]
    SVC["lib/services<br/>domain logic (pricing, stok, piutang)"]
    SER["lib/serialize<br/>field projection per role"]
    PRINT["app/cetak/*<br/>3 view print (A4 / surat jalan / thermal)"]
    MW --> API --> RBAC --> SVC --> SER
    UI --> PRINT
  end

  subgraph Data["Persistence"]
    PR["Prisma ORM"]
    DB[("SQLite file (WAL)")]
    PR --> DB
  end

  UI -->|"HTTP JSON (cookie session)"| MW
  IDB -->|"batch sync POST"| API
  SVC --> PR
  AUD["AuditLog<br/>append-only"] -.-> SVC
```

**Alur request singkat:** browser → `middleware.ts` (hanya cek keberadaan & validitas token, kasar) → route handler → `requirePermission()` (tepat, per-endpoint) → service (business logic) → Prisma → serializer (memilih field sesuai role) → response JSON. Tidak ada satu pun route yang mengembalikan objek Prisma mentah.

### 0.2 Module List

| # | Modul | Tanggung jawab | Dependensi |
|---|-------|----------------|------------|
| M1 | `lib/domain` | Tipe murni + aturan bisnis tanpa I/O: pricing tier, konversi satuan, MOQ, kalkulasi piutang | — (daun) |
| M2 | `lib/rbac` + `lib/permissions` | Matriks role→permission, `requirePermission()`, `assertOwnerOnly()` | M1 |
| M3 | `lib/serialize` | DTO per role; membuang `costPrice`/margin sebelum keluar proses | M1, M2 |
| M4 | `lib/services/product` | CRUD produk, unit, tier harga, harga khusus pelanggan | M1, M6 |
| M5 | `lib/services/customer` | Pelanggan, limit piutang/tempo, kredit tersedia | M1, M6 |
| M6 | `lib/services/db` | Prisma client singleton, helper transaksi | Prisma |
| M7 | `lib/services/sale` | Buat transaksi, recompute harga server-side, MOQ, void | M1, M4, M5, M6, M8 |
| M8 | `lib/services/stock` | Ledger `StockMovement` (append-only) + cache `stockBase` | M1, M6 |
| M9 | `lib/services/receivable` | Piutang, pembayaran sebagian/penuh, overdue | M5, M7, M6 |
| M10 | `lib/services/purchase` | Stok masuk dari supplier, opname | M8, M6 |
| M11 | `lib/services/report` | Penjualan, stok, terlaris; `profit` hanya Owner | M7, M8, M9 |
| M12 | `lib/services/audit` | `audit()` append-only, akses log hanya Owner | M6 |
| M13 | `lib/services/auth` + `session` | Login/logout, bcrypt, tabel Session | M6, M12 |
| M14 | `lib/offline` | IndexedDB queue, retry, resolusi duplikat | kontrak API (M15) |
| M15 | `app/api/**` | HTTP contract tipis: validasi Zod → M2 → service → M3 | M2–M13 |
| M16 | `app/cetak/**` | 3 view print A4/surat jalan/thermal | M3 (read-only) |
| M17 | `app/(app)/**` | UI dashboard, kasir, master, laporan | M14, M15 |

### 0.3 Dependency Map (arah wajib, tanpa siklus)

```
app/** (route & UI)
   └──▶ lib/services/*  ──▶ lib/domain
   └──▶ lib/rbac, lib/serialize          │
   └──▶ lib/offline (client only)        ▼
                                   prisma client (M6)
                                        │
                                   SQLite / AuditLog

larangan:
  lib/domain        ──X──▶ prisma | next/* | react   (domain murni, tanpa infra)
  lib/serialize     ──X──▶ app/**                    (serializer tidak boleh tahu route)
  lib/services/*    ──X──▶ lib/serialize              (service tidak tahu representasi HTTP;
                                                      filter role hanya di lapisan API)
  app/api/route A   ──X──▶ app/api/route B           (rute tidak saling memanggil; lewat service)
  lib/offline       ──X──▶ prisma                    (client bundle tanpa server dep)
```

Aturan anti-siklus: dependensi selalu "ke bawah" (route → service → domain) dan "ke luar" hanya untuk infrastruktur (`prisma`, `bcrypt`, `jose`). Lint rule (opsional, `eslint-plugin-boundaries`) dapat menegakkan batas ini di CI.

---

## 1. Struktur Folder Lengkap

```
pos-grosir/
├── package.json
├── next.config.ts                  # header keamanan, termasuk `Permissions-Policy: camera=(self), microphone=()`
├── tsconfig.json
├── tailwind.config.ts
├── .env                             # DATABASE_URL="file:./dev.db", SESSION_SECRET, SEED_OWNER_PASSWORD
├── .env.example
├── middleware.ts                    # coarse guard (cek cookie JWT saja, tanpa DB)
├── public/
│   ├── manifest.webmanifest         # PWA manifest
│   ├── sw.js                        # service worker (shell cache + Background Sync fallback)
│   └── icons/ (icon-192.png, icon-512.png, maskable.png)
│
├── prisma/
│   ├── schema.prisma                # seluruh skema (lihat §2)
│   ├── seed.ts                      # seed data (lihat §7)
│   └── migrations/
│
├── src/
│   ├── app/
│   │   ├── layout.tsx               # root: <html>, font, toast provider
│   │   ├── globals.css              # tailwind + @media print rules global
│   │   ├── page.tsx                 # redirect → /kasir atau /login
│   │   │
│   │   ├── (auth)/                  # layout polos, tanpa sidebar
│   │   │   ├── login/page.tsx
│   │   │   └── layout.tsx
│   │   │
│   │   ├── (app)/                   # semua halaman setelah login
│   │   │   ├── layout.tsx           # sidebar + topbar + session guard (server component)
│   │   │   ├── dashboard/page.tsx
│   │   │   ├── kasir/page.tsx                   # MODUL 2: order cepat (scan HID + kamera)
│   │   │   ├── transaksi/page.tsx               # riwayat + filter + cetak ulang
│   │   │   ├── transaksi/[id]/page.tsx          # detail transaksi
│   │   │   ├── piutang/page.tsx                 # MODUL 3: laporan piutang/tunggakan
│   │   │   ├── piutang/[customerId]/page.tsx   # detail + riwayat pembayaran
│   │   │   ├── produk/page.tsx                  # MODUL 1: daftar produk
│   │   │   ├── produk/[id]/page.tsx             # edit (tier harga, satuan, MOQ, stok min)
│   │   │   ├── produk/baru/page.tsx
│   │   │   ├── pelanggan/page.tsx
│   │   │   ├── pelanggan/[id]/page.tsx
│   │   │   ├── supplier/page.tsx
│   │   │   ├── stok/page.tsx                    # MODUL 4: laporan stok + peringatan min
│   │   │   ├── stok/masuk/page.tsx              # pembelian supplier
│   │   │   ├── stok/masuk/[id]/page.tsx
│   │   │   ├── stok/opname/page.tsx
│   │   │   ├── stok/kartu/[productId]/page.tsx  # kartu stok (mutasi)
│   │   │   ├── laporan/page.tsx                 # index laporan
│   │   │   ├── laporan/penjualan/page.tsx
│   │   │   ├── laporan/laba/page.tsx            # OWNER ONLY
│   │   │   ├── laporan/stok/page.tsx
│   │   │   ├── pengguna/page.tsx                # OWNER ONLY: manajemen user
│   │   │   ├── pengaturan/page.tsx              # OWNER ONLY: diskon global, toko
│   │   │   └── audit/page.tsx                   # OWNER ONLY: audit log
│   │   │
│   │   ├── cetak/                    # MODUL 6: view print terpisah (layout sendiri, tanpa sidebar)
│   │   │   ├── layout.tsx
│   │   │   ├── faktur/[id]/page.tsx             # A4 (print via browser)
│   │   │   ├── surat-jalan/[id]/page.tsx        # A4
│   │   │   └── struk/[id]/page.tsx              # thermal 58/80mm, plain text
│   │   │
│   │   └── api/                     # MODUL 3 kontrak (lihat §3) — tipis, tanpa bisnis logic
│   │       ├── auth/ (login|route.ts, logout/route.ts, me/route.ts)
│   │       ├── products/
│   │       │   ├── route.ts                       # GET list, POST create
│   │       │   ├── [id]/route.ts                  # GET, PATCH
│   │       │   ├── [id]/prices/route.ts           # GET, PUT  (tier harga)
│   │       │   ├── barcode/[code]/route.ts        # GET scan
│   │       │   └── stock/ (report/route.ts, movements/route.ts, low/route.ts, adjustments/route.ts)
│   │       ├── units/route.ts
│   │       ├── customers/ (route.ts, [id]/route.ts, [id]/prices/route.ts)
│   │       ├── suppliers/route.ts
│   │       ├── sales/ (route.ts, [id]/route.ts, [id]/void/route.ts, [id]/payments/route.ts)
│   │       ├── receivables/ (route.ts, summary/route.ts, [saleId]/payments/route.ts)
│   │       ├── purchases/ (route.ts, [id]/route.ts, [id]/receive/route.ts)
│   │       ├── reports/ (sales/route.ts, profit/route.ts, stock/route.ts, top-products/route.ts)
│   │       ├── users/ (route.ts, [id]/route.ts, [id]/reset-password/route.ts)
│   │       ├── settings/route.ts
│   │       ├── audit-logs/route.ts
│   │       └── sync/ (transactions/route.ts, master/route.ts, status/route.ts)
│   │
│   ├── lib/
│   │   ├── domain/                  # M1 — murni, tanpa I/O (diuji unit test gratis)
│   │   │   ├── types.ts             # Role, PaymentType, SaleStatus, DTO kontrak
│   │   │   ├── pricing.ts           # resolvePrice(tiers, customerPrice, qtyBase, unitFactor)
│   │   │   ├── units.ts             # konversi pcs/lusin/karton/kg ↔ base
│   │   │   ├── money.ts             # semua rupiah = integer (lihat ADR-2)
│   │   │   ├── moq.ts               # validasi minimum order qty
│   │   │   └── receivable.ts        # sisa tagihan, jatuh tempo, overdue
│   │   ├── permissions.ts           # PERMISSION matrix (role → set<Permission>)
│   │   ├── rbac.ts                  # requirePermission(), assertOwnerOnly()
│   │   ├── auth/
│   │   │   ├── password.ts          # bcrypt hash/verify (bcryptjs)
│   │   │   ├── token.ts             # HMAC (jose) untuk middleware
│   │   │   └── session.ts           # buat/baca/hapus session table
│   │   ├── serialize/
│   │   │   ├── product.ts           # toProductDto(product, role)
│   │   │   ├── customer.ts          # toCustomerDto(customer, role, scope)
│   │   │   ├── sale.ts              # toSaleDto(sale, role)
│   │   │   ├── report.ts            # laba hanya role OWNER
│   │   │   └── select.ts            # SELECT clause bersama (costPrice hanya di klause owner)
│   │   ├── services/ (auth|product|customer|sale|stock|receivable|purchase|report|audit|settings)
│   │   │   ├── db.ts                # PrismaClient singleton + withTx()
│   │   │   └── *.ts                 # satu file per modul, fungsi eksplisit
│   │   ├── offline/                 # M14 — client only
│   │   │   ├── idb.ts               # openDB, schema IndexedDB (v1)
│   │   │   ├── queue.ts             # enqueue/ack/retry, backoff
│   │   │   ├── sync.ts              # flush loop, navigator online listener
│   │   │   └── conflict.ts          # resolusi duplikat & conflict handling
│   │   ├── api/                     # helper lapisan HTTP
│   │   │   ├── guard.ts             # handler wrapper: session → requirePermission → Zod
│   │   │   ├── validate.ts          # Zod schemas per endpoint
│   │   │   ├── response.ts          # ok()/fail() envelope
│   │   │   └── errors.ts            # AppError + error code
│   │   ├── print/
│   │   │   ├── layout.ts            # helper rincian toko, format terbilang
│   │   │   └── format.ts            # rupiah, tanggal ID, nomor faktur
│   │   ├── barcode.ts               # normalisasi + validasi kode scan (murni, tanpa I/O)
│   │   ├── fullscreen.ts            # helper Fullscreen API: supportsFullscreen, getFullscreenElement, requestElementFullscreen, exitFullscreen, FULLSCREEN_EVENTS
│   │   └── uuid.ts, basePath.ts, pricing-client.ts   # uuid v4 client+server, base path, hitung harga di klien
│   │
│   ├── components/
│   │   ├── ui/ (Button, Input, Select, Dialog, Table, Badge, Toast, FullscreenButton)
│   │   ├── layout/ (Sidebar.tsx, Topbar.tsx, RoleGate.tsx)   # RoleGate hanya menyembunyikan menu
│   │   ├── kasir/ (CartLine, PriceTierBadge, QtyInput)
│   │   ├── produk/ (PriceTierEditor, UnitConversionEditor)
│   │   ├── laporan/ (SummaryCards, SalesTable, ProfitTable)
│   │   └── print/ (PrintToolbar, PrintButton)
│   │
│   ├── hooks/ (idb.ts, useOnlineStatus.ts, usePermissions.ts, useSyncQueue.ts)
│   └── types/ (api.ts — tipe response API, shared.ts)
│
├── tests/ (domain/pricing.test.ts, domain/units.test.ts, rbac/matrix.test.ts, api/sales.test.ts)
└── docs/ (CHANGELOG.md, DEPLOY.md)
```

**Catatan:** semua halaman server membaca data lewat `lib/services/*` langsung (bukan lewat fetch ke API sendiri) — API route hanya untuk kebutuhan client component & sync. Ini menghindari dobel-kerja dan menjaga satu jalur bisnis logic.

**Catatan PWA & layar penuh:** manifest dinamis ada di `src/app/manifest.ts` dan memakai `display: "fullscreen"` dengan `display_override: ["fullscreen", "standalone"]`, sehingga aplikasi yang dipasang (Add to Home Screen) berjalan tanpa UI browser. Nilai ini hanya berlaku pada mode terpasang, bukan pada tab browser biasa; iOS Safari mengabaikan manifest fullscreen dan tetap memakai perilaku *standalone*. Fullscreen di dalam aplikasi memakai helper `lib/fullscreen.ts`: tombol kamera memanggil Fullscreen API native dengan fallback *immersive* CSS, sedangkan tombol header (`components/ui/FullscreenButton.tsx`) memfullscreen-kan `document.documentElement` dan menyembunyikan dirinya bila API tidak tersedia. Di iPhone Safari Fullscreen API untuk elemen tidak didukung, jadi tombol header tidak tampil dan kamera memakai *immersive*.

---

## 2. Skema Database (Prisma)

```prisma
// prisma/schema.prisma

generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "sqlite"
  url      = env("DATABASE_URL")   // "file:./dev.db"
}

// ---------------------------------------------------------------------------
// KONVENSI (lihat ADR-2 & ADR-3):
//  * SQLite TIDAK mendukung blok `enum` Prisma → semua "enum" berupa String
//    + union type TypeScript di lib/domain/types.ts + validasi Zod di lapisan API.
//    Saat upgrade ke PostgreSQL, kolom ini di-cast jadi enum native tanpa ubah app code.
//  * Semua uang = Integer Rupiah (tanpa desimal). Semua qty = Integer satuan terkecil.
//  * ID master data = cuid() (server). ID transaksi & payment = UUID dari client
//    (wajib untuk offline sync → idempotency). Jangan tambahkan default di Sale.id.
// ---------------------------------------------------------------------------

model User {
  id           String    @id @default(cuid())
  username     String    @unique
  passwordHash String
  name         String
  role         String // "OWNER" | "ADMIN" | "KASIR"
  isActive     Boolean   @default(true)
  mustChangePassword Boolean @default(true)
  createdAt    DateTime  @default(now())
  updatedAt    DateTime  @updatedAt

  sessions   Session[]
  sales      Sale[]
  payments   Payment[]
  audits     AuditLog[]
  stockMoves StockMovement[]

  @@index([role, isActive])
}

model Session {
  id         String    @id            // sha256(token) — token asli hanya di cookie HttpOnly
  userId     String
  expiresAt  DateTime
  createdAt  DateTime  @default(now())
  lastSeenAt DateTime  @default(now())
  userAgent  String?
  ip         String?
  revokedAt  DateTime?

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId])
  @@index([expiresAt])
}

model Unit {
  id       String  @id @default(cuid())
  code     String  @unique   // "PCS", "LUSIN", "KARTON", "BOX", "KG"
  name     String            // "Pcs", "Lusin", "Karton"
  // faktor konversi relatif ke SATUAN DASAR GLOBAL.
  // Keputusan (ADR-4): satuan berbagi skala global agar konversi lintas produk seragam.
  factor   Int               // PCS=1, LUSIN=12, KARTON=100, BOX=24, KG=1000 (gram)
  isActive Boolean @default(true)

  productUnits ProductUnit[]
  priceTiers   ProductPriceTier[]
  customerPxs  CustomerPrice[]
  moves        StockMovement[]
  saleItems    SaleItem[]
  purchaseItems PurchaseItem[]
}

// Jembatan produk ↔ satuan: satuan mana yang dipakai produk + faktornya per produk.
// (mis. Indomie: 1 KARTON = 40 pcs, sedangkan produk lain 1 KARTON = 100 pcs)
model ProductUnit {
  id       String @id @default(cuid())
  productId String
  unitId   String
  factor   Int    // qty dalam satuan ini × factor = qty base (wajib ≥1)
  isDefault Boolean @default(false) // satuan yang dipakai saat scan/input

  product Product @relation(fields: [productId], references: [id], onDelete: Cascade)
  unit    Unit    @relation(fields: [unitId], references: [id])

  @@unique([productId, unitId])
  @@index([unitId])
}

model Product {
  id          String  @id @default(cuid())
  sku         String  @unique
  name        String
  barcode     String? @unique            // scanner HID mengirim string ini
  description String?
  baseUnitId  String                     // satuan terkecil (PCS / gram)
  stockBase   Int     @default(0)         // cache saldo (pcs). Sumber kebenaran = StockMovement
  minStock    Int     @default(0)        // peringatan stok minimum
  moqBase     Int     @default(1)         // MOQ dalam satuan dasar
  costPrice   Int     @default(0)        // ⚠️ RAHASIA OWNER — modal per 1 satuan dasar
  lastCostPrice Int   @default(0)         // harga beli terakhir (Owner saja)
  supplierId  String?
  isActive    Boolean @default(true)
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  baseUnit    Unit              @relation(fields: [baseUnitId], references: [id])
  supplier    Supplier?         @relation(fields: [supplierId], references: [id])
  units       ProductUnit[]
  priceTiers  ProductPriceTier[]
  customerPxs CustomerPrice[]
  movements   StockMovement[]
  saleItems   SaleItem[]
  purchaseItems PurchaseItem[]

  @@index([isActive, name])
  @@index([supplierId])
}

// Harga bertingkat. Contoh payload tier untuk produk di §7:
//   {unitId: PCS,   minQty: 1,   priceAmount: 10000}     → ≥1 pcs      Rp10.000/pcs
//   {unitId: LUSIN, minQty: 1,   priceAmount: 110000}    → ≥12 pcs     Rp110.000/lusin
//   {unitId: KARTON,minQty: 1,   priceAmount: 1000000}   → ≥100 pcs    Rp1.000.000/karton
// minQtyBase (materialisasi) = minQty × unit.factor — threshold dalam satuan dasar.
model ProductPriceTier {
  id         String  @id @default(cuid())
  productId  String
  unitId     String            // satuan tempat harga dinyatakan
  minQty     Int               // minimum qty (dalam unitId) untuk tier ini
  minQtyBase Int               // = minQty × Unit.factor (di-cache agar pencarian harga O(1))
  priceAmount Int              // harga PER unitId, dalam Rupiah
  priority   Int     @default(0)
  isActive   Boolean @default(true)
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt

  product Product @relation(fields: [productId], references: [id], onDelete: Cascade)
  unit    Unit    @relation(fields: [unitId], references: [id])

  @@unique([productId, unitId, minQty])
  @@index([productId, isActive])
}

// Harga khusus per pelanggan — MENIMPA seluruh tier saat customerId terpilih pada transaksi.
model CustomerPrice {
  id         String  @id @default(cuid())
  customerId String
  productId  String
  unitId     String            // dinyatakan per satuan apa (mis. KARTON)
  minQty     Int     @default(1)
  minQtyBase Int     @default(1) // = minQty × factor
  priceAmount Int              // Rupiah per unitId
  note       String?
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt

  customer Customer @relation(fields: [customerId], references: [id], onDelete: Cascade)
  product  Product  @relation(fields: [productId], references: [id], onDelete: Cascade)
  unit     Unit     @relation(fields: [unitId], references: [id])

  @@unique([customerId, productId, unitId, minQty])
  @@index([customerId])
  @@index([productId])
}

model Customer {
  id          String  @id @default(cuid())
  code        String  @unique
  name        String
  phone       String?
  address     String?
  note        String?
  limitPiutang Int    @default(0)        // plafon berutang (Rupiah)
  limitTempo  Int     @default(0)        // tempo hari
  isActive    Boolean @default(true)
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  prices  CustomerPrice[]
  sales   Sale[]
  payments Payment[]

  @@index([name])
  @@index([isActive])
}

model Supplier {
  id        String  @id @default(cuid())
  name      String
  phone     String?
  address   String?
  note      String?
  isActive  Boolean @default(true)
  createdAt DateTime @default(now())

  products  Product[]
  purchases Purchase[]

  @@index([isActive])
}

model StockMovement {
  id           String  @id @default(cuid())
  productId    String
  type         String  // "PURCHASE" | "SALE" | "ADJUSTMENT" | "VOID_SALE" | "INITIAL"
  qtyDelta     Int     // positif masuk, negatif keluar (satuan dasar)
  balanceAfter Int     // snapshot saldo setelah gerakan ini (untuk kartu stok)
  unitId       String?  // satuan asal input (opsional, untuk tampilan)
  refType      String?  // "Sale" | "Purchase" | "Adjustment"
  refId        String?  // id record rujukan
  note         String?  // alasan opname / koreksi
  userId       String
  createdAt    DateTime @default(now())
  syncedAt     DateTime?

  product  Product @relation(fields: [productId], references: [id])
  unit     Unit?   @relation(fields: [unitId], references: [id])
  user     User    @relation(fields: [userId], references: [id])

  @@index([productId, createdAt])   // kartu stok / riwayat mutasi
  @@index([type, createdAt])       // laporan stok harian
  @@index([refType, refId])
}

model Sale {
  id         String   @id                 // ⚠️ UUID dari CLIENT (offline) — tanpa default
  code       String   @unique              // nomor faktur, juga client-generated (lihat §5.3)
  customerId String?
  customerName String?                     // snapshot nama (tetap tampil saat pelanggan dihapus)
  createdBy  String                       // kasir yang membuat (bukan bisa diedit)
  paymentType String                      // "TUNAI" | "TEMPO"
  status     String   @default("COMPLETED") // "COMPLETED" | "VOIDED"
  source     String   @default("ONLINE")    // "ONLINE" | "OFFLINE"

  subtotal      Int @default(0)           // Σ item sebelum diskon
  lineDiscount  Int @default(0)
  globalDiscount Int @default(0)           // diskon global (setting Owner)
  total         Int @default(0)            // yang harus dibayar
  paidAmount    Int @default(0)            // terbayar awal (tunai/DP) + pembayaran piutang
  change        Int @default(0)

  occurredAt   DateTime                    // WAKTU TRANSAKSI asli (dari client)
  receivedAt   DateTime  @default(now())    // waktu server menerima (audit/skew check)
  dueDate      DateTime?                   // jatuh tempo = occurredAt + customer.limitTempo
  isOverdueCached Boolean @default(false)   // penanda cepat untuk laporan (dihitung saat payment)

  voidedAt     DateTime?
  voidedBy     String?
  voidReason   String?
  voidReversalId String?                   // StockMovement pembalikan stok saat void

  printCount   Int   @default(0)           // hitungan cetak ulang (watermark)
  note         String?
  syncBatchId  String?                     // batch sync yang membawanya
  createdAt    DateTime  @default(now())

  customer Customer? @relation(fields: [customerId], references: [id])
  creator  User      @relation(fields: [createdBy], references: [id])
  items    SaleItem[]
  payments Payment[]

  @@index([occurredAt])            // laporan harian/bulanan
  @@index([createdBy, occurredAt]) // laporan per kasir / limit "shift sendiri"
  @@index([customerId, occurredAt])
  @@index([status, occurredAt])
}

model SaleItem {
  id           String @id @default(cuid())
  saleId       String
  productId    String
  // snapshot agar riwayat/faktur tidak berubah walau master diedit
  productName  String
  sku          String
  unitId       String
  unitCode     String
  qtyBase      Int                      // kuantitas dalam satuan dasar
  qtyUnit      Int                      // kuantitas yang diketik (dalam unitId)
  unitFactor   Int                      // snapshot factor
  tierUnitId   String?                  // tier mana yang dipakai (untuk audit harga)
  unitPrice    Int                      // harga per satuan dasar (hasil resolvePrice)
  priceAmount  Int                      // harga tier per unitId (tampilan)
  discount     Int     @default(0)
  total        Int                      // (qtyBase × unitPrice) − discount
  costPrice    Int     @default(0)       // ⚠️ modal snapshot — RAHASIA OWNER, untuk laba/rugi

  sale    Sale    @relation(fields: [saleId], references: [id], onDelete: Cascade)
  product Product @relation(fields: [productId], references: [id])
  unit    Unit    @relation(fields: [unitId], references: [id])

  @@index([saleId])
  @@index([productId])
}

model Payment {
  id        String   @id                 // UUID dari CLIENT (offline) — tanpa default
  saleId    String
  customerId String?
  amount    Int                        // Rupiah, > 0
  method    String                     // "TUNAI" | "TRANSFER" | "QRIS" | "LAIN"
  kind      String                     // "SALE"  = pembayaran saat transaksi (tunai/DP)
                                       //         = penerimaan piutang oleh Admin/Owner
  occurredAt DateTime                  // waktu asli (client)
  receivedAt DateTime  @default(now())
  userId    String                     // siapa yang menerima (kasir untuk SALE, Admin/Owner untuk RECEIPT)
  note      String?
  syncBatchId String?

  sale     Sale     @relation(fields: [saleId], references: [id], onDelete: Restrict)
  customer Customer? @relation(fields: [customerId], references: [id])
  creator  User      @relation(fields: [userId], references: [id])

  @@index([saleId])
  @@index([customerId, occurredAt])   // riwayat pembayaran per pelanggan
  @@index([kind, receivedAt])          // laporan penerimaan kas harian
}

model Purchase {
  id          String   @id @default(cuid())
  code        String   @unique          // nomor stok masuk
  supplierId  String
  status      String   @default("RECEIVED") // "DRAFT" | "RECEIVED"
  totalCost   Int      @default(0)      // ⚠️ RAHASIA OWNER (nilai beli)
  userId      String
  receivedAt  DateTime @default(now())
  note        String?

  supplier Supplier        @relation(fields: [supplierId], references: [id])
  creator  User            @relation(fields: [userId], references: [id])
  items    PurchaseItem[]

  @@index([receivedAt])
  @@index([supplierId, receivedAt])
}

model PurchaseItem {
  id         String @id @default(cuid())
  purchaseId String
  productId  String
  unitId     String
  qtyUnit    Int                     // qty dalam satuan pembelian
  unitFactor Int                    // konversi → base
  qtyBase    Int
  unitCost   Int                    // harga beli per satuan dasar ⚠️ OWNER ONLY
  total      Int

  purchase Purchase @relation(fields: [purchaseId], references: [id], onDelete: Cascade)
  product  Product  @relation(fields: [productId], references: [id])
  unit     Unit     @relation(fields: [unitId], references: [id])

  @@index([purchaseId])
}

model AuditLog {
  id         String   @id @default(cuid())
  actorId    String?
  actorName  String?                  // snapshot (user bisa dihapus)
  actorRole  String?
  action     String                  // lihat daftar di §4.4
  entityType String                  // "Sale" | "Product" | "User" | "Session" | ...
  entityId   String?
  detail     String?                  // JSON.stringify(diff/summary), ≤ 4KB
  ip         String?
  userAgent  String?
  createdAt  DateTime  @default(now())

  actor User? @relation(fields: [actorId], references: [id], onDelete: SetNull)

  @@index([createdAt])               // tampilan audit log (terbaru dulu)
  @@index([actorId, createdAt])
  @@index([action, createdAt])
}

model Setting {
  key       String   @id              // "store_name", "global_discount", "receipt_header", ...
  value     String                    // selalu string; parsing oleh domain layer
  updatedBy String?
  updatedAt DateTime @updatedAt
}

// Singleton status pemeliharaan sistem (additive; satu baris id="singleton").
model SystemState {
  id             String    @id @default("singleton")
  maintenance    Boolean   @default(false)
  reason         String?
  detail         String?
  maintenanceAt  DateTime?
  maintenanceBy  String?
  updatedAt      DateTime  @updatedAt
}
```

### 2.2 Mode pemeliharaan (`SystemState`)

Status pemeliharaan disimpan di tabel `SystemState` singleton (`id="singleton"`), bukan di `Setting`, agar penambahan fitur ini **additive** dan tidak menyentuh baris pengaturan lama. Perubahan status dicatat di `AuditLog` (`MAINTENANCE_ENABLED`/`MAINTENANCE_UPDATED`/`MAINTENANCE_DISABLED`).

### 2.1 Relasi yang perlu diperhatikan saat migrasi

| Relasi | Catatan |
|--------|---------|
| `Payment → Sale` | `onDelete: Restrict` — pembayaran tidak boleh ikut hilang saat data diedit; hanya boleh terhapus bila Sale di-void, dan itu pun tercatat di AuditLog. |
| `Sale` ↔ `Customer` | Optional: transaksi tunai tanpa pelanggan tetap sah. |
| `Sale.voidReversalId` | Bukan FK (dibuat setelah void) — cukup String. |
| Cascade | `SaleItem → Sale` | Cascade (baris transaksi tidak bermakna tanpa transaksinya). `Payment → Sale` tetap Restrict seperti di atas. |

---

## 3. Kontrak API

### 3.1 Konvensi (wajib konsisten untuk semua endpoint)

| Aspek | Keputusan |
|-------|-----------|
| Base path | `/api/**` |
| Auth | Cookie `sid` (HttpOnly, SameSite=Lax, Secure di prod). Tidak ada Bearer token untuk UI. |
| Envelope sukses | `{ "ok": true, "data": <T>, "meta"?: {page,total,pageSize} }` |
| Envelope gagal | `{ "ok": false, "error": { "code": "PERMISSION_DENIED", "message": "...", "fields"?: {"sku":"wajib"} } }` |
| Status | 200 ok · 201 created · 400 VALIDATION_ERROR · 401 UNAUTHENTICATED · 403 PERMISSION_DENIED · 404 NOT_FOUND · 409 CONFLICT (stok/harga) · 422 BIZ_RULE_VIOLATION (MOQ/limit) · 500 INTERNAL · 503 MAINTENANCE_MODE (respons generik untuk non-MASTER saat maintenance aktif) |
| List | Query `?page=1&pageSize=25&q=` → `{data:{items:[],total,page,pageSize}}` |
| Idempotensi | `POST /sales` & `POST /sync/transactions` menerima `id` (UUID client); ulang kirim = 409 `ALREADY_EXISTS` atau status `duplicate` |
| Validasi body | Zod di `lib/api/validate.ts`; gagal → 400 + `fields` |
| Harga | Server **selalu** menghitung ulang harga dari tier/harga khusus. Harga dari client hanya dipakai untuk menampilkan preview, bukan untuk persist. |
| Field rahasia | `costPrice`, `lastCostPrice`, `unitCost`, `totalCost`, `profit*` **tidak pernah** ada dalam response untuk role ≠ OWNER. Dilakukan di serializer/`select`, bukan di UI. |

Notasi akses: `ALL` = 3 role · `ADMIN+` = Owner+Admin · `OWNER` = Owner saja · `KASIR-SCOPED` = Kasir boleh tapi payload di-proyeksi/limit ke data sendiri.

---

### 3.2 Auth — `app/api/auth`

| Method | Path | Akses | Keterangan |
|--------|------|-------|-----------|
| POST | `/api/auth/login` | publik | login |
| POST | `/api/auth/logout` | ALL | hapus session |
| GET | `/api/auth/me` | ALL | profil + permission list (dipakai `usePermission`) |

**POST `/api/auth/login`**
```jsonc
// req
{ "username": "owner", "password": "Owner123!" }
// 200
{ "ok": true, "data": {
  "user": { "id": "cme...", "name": "Pak Budi", "role": "OWNER", "mustChangePassword": false },
  "permissions": ["sale.create","sale.void","product.create","product.edit","price.edit",
                  "stock.in","stock.adjust","receivable.view","receivable.receive",
                  "report.sales","report.profit","customer.view.full","customer.edit",
                  "user.manage","settings.manage","audit.view"]
}}
// Set-Cookie: sid=<opaque>; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800
// 401 { "ok": false, "error": { "code":"INVALID_CREDENTIALS","message":"Username atau password salah" } }
```

**GET `/api/auth/me`**
```jsonc
{ "ok": true, "data": {
  "user": {"id":"...","username":"kasir1","name":"Siti","role":"KASIR","mustChangePassword":true},
  "permissions": ["sale.create","report.sales.self","product.view","customer.view.transaction"],
  "shift": { "startedAt": "2026-11-29T07:00:00+07:00" }
}}
```

---

### 3.3 Master Produk & Satuan — `app/api/products`, `app/api/units`

| Method | Path | Akses | Keterangan |
|--------|------|-------|-----------|
| GET | `/api/products` | ALL | list; field costPrice hanya OWNER |
| POST | `/api/products` | ADMIN+ | create |
| GET | `/api/products/:id` | ALL | detail (proyeksi per role) |
| PATCH | `/api/products/:id` | ADMIN+ | update (bukan harga) |
| GET | `/api/products/barcode/:code` | ALL | dipakai scanner HID saat order cepat |
| GET | `/api/products/:id/prices` | ALL | tier harga (harga jual = boleh) |
| PUT | `/api/products/:id/prices` | ADMIN+ | ganti seluruh tier (upsert) |
| GET | `/api/units` | ALL | daftar satuan aktif |
| POST | `/api/units` | ADMIN+ | buat satuan baru |
| GET | `/api/products/stock/report` | ALL (field) | qty semua; `costValue` hanya OWNER |
| GET | `/api/products/stock/low` | ALL (`stock.view`) | stok di bawah minimum |
| GET | `/api/products/stock/movements?productId=` | ADMIN+ | kartu stok |
| POST | `/api/products/stock/adjustments` | ADMIN+ | opname/penyesuaian |

**GET `/api/products?q=mie&page=1`** — proyeksi per role via `toProductDto(product, role)`:

```jsonc
// OWNER (lengkap)
{ "ok": true, "data": { "items": [{
  "id":"cmq1...","sku":"MIE-001","name":"Indomie Goreng","barcode":"8992387001",
  "baseUnit":{"code":"PCS","name":"Pcs","factor":1},
  "units":[{"unit":{"code":"LUSIN","name":"Lusin"},"factor":12,"isDefault":false},
           {"unit":{"code":"KARTON","name":"Karton"},"factor":40,"isDefault":true}],
  "stockBase":320,"minStock":100,"moqBase":1,"isActive":true,
  "priceTiers":[{"unitCode":"PCS","minQty":1,"minQtyBase":1,"priceAmount":10000},
                {"unitCode":"LUSIN","minQty":1,"minQtyBase":12,"priceAmount":110000},
                {"unitCode":"KARTON","minQty":1,"minQtyBase":40,"priceAmount":400000}],
  "costPrice":7500,"lastCostPrice":7400,          // ⚠️ hanya muncul utk OWNER
  "supplier":{"id":"...","name":"CV Sumber Makmur"}
}], "total":1,"page":1,"pageSize":25 }}

// KASIR / ADMIN — objek sama, TANPA key costPrice & lastCostPrice & supplier
// (dihapus dari JSON, bukan disembunyikan di UI)
```

**POST `/api/products` (ADMIN+)** — 201
```jsonc
// req
{ "sku":"MIE-001","name":"Indomie Goreng","barcode":"8992387001","baseUnitCode":"PCS",
  "units":[{"unitCode":"LUSIN","factor":12},{"unitCode":"KARTON","factor":40,"isDefault":true}],
  "minStock":100,"moqBase":1,"costPrice":7500,"supplierId":"cmq9...",
  "priceTiers":[{"unitCode":"PCS","minQty":1,"priceAmount":10000},
                {"unitCode":"KARTON","minQty":1,"priceAmount":400000}] }
// resp 201 { "ok": true, "data": { "product": { ...dto OWNER... } } }
// 409 CONFLICT { error.code:"SKU_TAKEN" | "BARCODE_TAKEN" }
```

**PUT `/api/products/:id/prices` (ADMIN+)** — ganti penuh, atomik:
```jsonc
// req
{ "priceTiers":[{"unitCode":"PCS","minQty":1,"priceAmount":10000},
                {"unitCode":"LUSIN","minQty":1,"priceAmount":110000},
                {"unitCode":"KARTON","minQty":1,"priceAmount":400000}],
  "reason":"penyesuaian harga supplier" }      // masuk AuditLog
// resp 200 { "ok": true, "data": { "priceTiers":[...] } }
// efek samping: AuditLog action=PRICE_TIER_CHANGED (before/after di detail)
```

**GET `/api/products/barcode/:code`** — izin `product.view`; lookup **barcode lebih dulu, lalu fallback SKU** (nilai `term` apa adanya, kemudian `term.toUpperCase()`), 404 `NOT_FOUND` bila keduanya tidak ada. Respons untuk kasir sudah termasuk tier harga & stok (untuk validasi MOQ/stock).

**Alur scan di kasir:** `src/lib/barcode.ts` menormalkan kandidat (`normalizeScanCode`) dan menyaring yang tidak masuk akal (`isPlausibleScan`) sebelum lookup — listener HID hanya mengumpulkan karakter, bukan menembak API per ketikan. Urutan resolusi: (1) lookup online ke `/api/products/barcode/:code`; (2) bila offline/gagal, cari di cache IndexedDB `products` (cocok barcode/SKU/nama); (3) masukkan ke keranjang. Pemisahan normalisasi dari I/O membuat aturan kode identik di jalur online maupun offline.

---

### 3.4 Pelanggan — `app/api/customers`

| Method | Path | Akses | Keterangan |
|--------|------|-------|-----------|
| GET | `/api/customers?q=` | ALL | **KASIR**: proyeksi `CustomerTransactionDto` |
| POST | `/api/customers` | ADMIN+ | create |
| GET | `/api/customers/:id` | ALL | proyeksi per role |
| PATCH | `/api/customers/:id` | ADMIN+ | edit (limit, tempo, aktif) |
| GET | `/api/customers/:id/prices` | ALL | harga khusus (harga jual = boleh) |
| PUT | `/api/customers/:id/prices` | ADMIN+ | ganti harga khusus |
| GET | `/api/customers/:id/receivables` | ADMIN+ | ringkas tagihan utk transaksi |

```jsonc
// GET /api/customers → milik KASIR (scope: hanya saat transaksi)
{ "ok": true, "data": { "items": [{
  "id":"cmq2...","code":"CUST-007","name":"Toko Berkah","phone":"0812xxxx",
  "limitPiutang":5000000, "limitTempo":30,
  "outstanding":0,             // utang berjalan
  "creditAvailable":5000000,   // limitPiutang − outstanding
  "appliedPrices":[{"productId":"cmq1...","product":"Indomie Goreng",
                    "unitCode":"KARTON","priceAmount":390000}]
}], "total":1, "page":1, "pageSize":25 }}

// milik OWNER/ADMIN → field tambahan: address, note, isActive, createdAt,
// riwayat ringkas { "totalSales": 42, "lastSaleAt": "..." }
```
> CATATAN desain: kasir **tidak** dapat riwayat piutang/tunggakan, hanya `creditAvailable` (turunan dari limit) agar bisa memutuskan transaksi tempo. Jika Owner menganggap ini terlalu luas, ganti dengan boolean `canTakeCredit` (lihat ADR-6).

**PUT `/api/customers/:id/prices` (ADMIN+)**
```jsonc
{ "prices":[ {"productId":"cmq1...","unitCode":"KARTON","minQty":1,"priceAmount":390000} ],
  "reason":"harga member tetap" }
// 200 { "ok":true,"data":{"prices":[...] } }
```

---

### 3.5 Supplier & Stok Masuk — `app/api/suppliers`, `app/api/purchases`

| Method | Path | Akses |
|--------|------|-------|
| GET/POST | `/api/suppliers` | ALL (GET) / ADMIN+ (POST) |
| PATCH | `/api/suppliers/:id` | ADMIN+ |
| GET | `/api/purchases` | ADMIN+ |
| POST | `/api/purchases` | ADMIN+ |
| GET | `/api/purchases/:id` | ADMIN+ |
| POST | `/api/purchases/:id/receive` | ADMIN+ |

```jsonc
// POST /api/purchases (ADMIN+) → 201, sekaligus menerima barang (status RECEIVED)
{ "supplierId":"cmq9...", "receivedAt":"2026-11-29T09:00:00+07:00", "note":"kirim pertama",
  "items":[ {"productId":"cmq1...","unitCode":"KARTON","qtyUnit":10,"unitCost":375000} ] }
// resp
{ "ok":true, "data":{ "purchase":{"id":"cmqA...","code":"SM-20261129-001","status":"RECEIVED",
  "totalCost":3750000,
  "movements":[{"productId":"cmq1...","qtyDelta":400,"balanceAfter":720}] } } }
// totalCost/unitCost tidak pernah masuk response non-OWNER: untuk ADMIN, ganti
// field dengan "totalCostHidden": true.
```

---

### 3.6 Penjualan — `app/api/sales`

| Method | Path | Akses | Keterangan |
|--------|------|-------|-----------|
| POST | `/api/sales` | ALL | buat transaksi online (idempoten via `id`) |
| GET | `/api/sales` | ALL (scoped) | riwayat; Kasir hanya `createdBy = dirinya` |
| GET | `/api/sales/:id` | ALL (scoped) | detail; Kasir hanya miliknya |
| POST | `/api/sales/:id/void` | ADMIN+ | void + balik stok + AuditLog |
| GET | `/api/sales/:id/payments` | ALL (scoped) | riwayat bayar |
| POST | `/api/sales/:id/payments` | ADMIN+ | **hanya** terima bayar piutang |
| PATCH | `/api/sales/:id/print-count` | ALL | naikkan counter cetak (watermark) |

**POST `/api/sales`** — dipakai mode online; bentuk identik dengan entri sync (§5.4):
```jsonc
// req
{ "id":"6f1c9a7e-8f0e-4a4a-9d91-1f2b3a4c5d6e",        // UUID client (wajib, idempotency key)
  "code":"TRX-20261129-8F2A",                            // nomor faktur client-generated
  "occurredAt":"2026-11-29T09:14:00+07:00",
  "customerId":"cmq2...",
  "paymentType":"TEMPO",
  "globalDiscount":0,
  "note":"",
  "items":[
    { "productId":"cmq1...", "unitCode":"KARTON", "qtyUnit":2, "qtyBase":80, "discount":0 },
    { "productId":"cmq3...", "unitCode":"PCS",   "qtyUnit":25, "qtyBase":25, "discount":0 }
  ],
  "initialPayment": { "method":"TUNAI", "amount":1000000 } }   // uang muka/DP utk tempo; tunai penuh = total

// resp 201 — server sudah recompute harga + validasi MOQ + kurangi stok + buat piutang
{ "ok": true, "data": {
  "sale": {
    "id":"6f1c9a7e-...","code":"TRX-20261129-8F2A",
    "customerId":"cmq2...","customerName":"Toko Berkah",
    "paymentType":"TEMPO","status":"COMPLETED",
    "subtotal":915000,"lineDiscount":0,"globalDiscount":0,"total":915000,
    "paidAmount":1000000,                     // = initialPayment.amount (0 bila tempo tanpa DP)
    "change":0,
    "occurredAt":"2026-11-29T09:14:00+07:00",
    "dueDate":"2026-12-29T09:14:00+07:00",     // + customer.limitTempo (30 hari)
    "items":[
      {"productId":"cmq1...","productName":"Indomie Goreng","unitCode":"KARTON",
       "qtyUnit":2,"qtyBase":80,"priceAmount":400000,"unitPrice":10000,
       "tierUnitCode":"KARTON","discount":0,"total":800000}
    ],
    "receivable": { "saleId":"6f1c9a7e-...","customer":"Toko Berkah",
                    "total":915000,"paid":1000000,"remaining":0,
                    "dueDate":"2026-12-29T09:14:00+07:00","isOverdue":false } // null bila tunai
  },
  "stock": [ {"productId":"cmq1...","stockBase":240,"reservedWarning":false} ]
}}

// 422 BIZ_RULE_VIOLATION
{ "ok":false, "error": { "code":"MOQ_VIOLATION",
  "message":"Minimal pembelian Indomie Goreng: 40 pcs (1 karton)", 
  "fields":{"items[0].qtyBase":"minimal 40"} } }
// 422 { code:"CREDIT_LIMIT_EXCEEDED", message:"Sisa limit Toko Berkah Rp500.000 < Rp915.000" }
// 422 { code:"STOCK_INSUFFICIENT", message:"Stok Indomie Goreng tersisa 40 pcs" }
// 409 { code:"ALREADY_EXISTS" } saat id/ code sudah pernah diproses (idempoten)
```

**GET `/api/sales?from=2026-11-29&to=2026-11-29&cashierId=&customerId=&paymentType=&status=`**
- KASIR: filter paksa `createdBy = session.userId`; field `costPrice`/margin tidak pernah dikirim; `revenue` tampil, `profit` tidak.
- ADMIN+: tanpa filter paksa, semua field kecuali `profit`/`costPrice` (Owner only).

```jsonc
{ "ok":true, "data":{ "items":[{
  "id":"6f1c9a7e-...","code":"TRX-20261129-8F2A","occurredAt":"2026-11-29T09:14:00+07:00",
  "customerName":"Toko Berkah","cashier":{"id":"cmq4...","name":"Siti"},
  "paymentType":"TEMPO","status":"COMPLETED","total":915000,"paidAmount":1000000,
  "remaining":0,"isOverdue":false,"itemCount":2,"printCount":1
}], "total":18,"page":1,"pageSize":25 }}

// GET /api/sales?scope=self  → resmi utk kasir (filter otomatis, 403 jika scope=other)
```

**POST `/api/sales/:id/void` (ADMIN+)**
```jsonc
// req { "reason":"salah input qty" }
// 200 { "ok":true, "data":{ "sale":{"id":"...","status":"VOIDED","voidedAt":"..."},
//        "stockReversal":{"movementId":"cmqB...","qtyDelta":80} } }
// 422 { code:"ALREADY_VOIDED" } · 403 utk KASIR · AuditLog action=SALE_VOIDED
```

**POST `/api/sales/:id/payments (ADMIN+, KASIR → 403 PERMISSION_DENIED)**
```jsonc
// req { "id":"<uuid client>", "amount":415000, "method":"TUNAI", "occurredAt":"2026-12-05T10:00:00+07:00", "note":"" }
// 201 { "ok":true, "data":{ "payment":{...}, "receivable":{ "saleId":"...","total":915000,
//        "paid":1415000,"remaining":-500000 → 0,"isOverdue":false } } }
// 422 { code:"PAYMENT_EXCEEDS_REMAINING" } · 422 { code:"SALE_NOT_TEMPO" }
```

---

### 3.7 Piutang — `app/api/receivables` (semua ADMIN+, KASIR dilarang)

| Method | Path | Akses |
|--------|------|-------|
| GET | `/api/receivables?customerId=&status=open\|overdue&page=` | ADMIN+ |
| GET | `/api/receivables/summary?asOf=` | ADMIN+ |
| GET | `/api/receivables/:customerId` | ADMIN+ |
| POST | `/api/receivables/:saleId/payments` | ADMIN+ (alias dari §3.6) |

```jsonc
// GET /api/receivables?status=overdue
{ "ok":true, "data":{
  "summary": { "totalReceivable":12500000, "overdue":3500000,
               "byCustomer":[{"customerId":"cmq2...","name":"Toko Berkah",
                              "outstanding":5000000,"oldestDueDate":"2026-11-20"}] },
  "items":[{ "saleId":"6f1c...","code":"TRX-20261129-8F2A","customerId":"cmq2...",
             "customerName":"Toko Berkah","total":915000,"paid":500000,
             "remaining":415000,"dueDate":"2026-12-29T09:14:00+07:00",
             "daysOverdue":0,"payments":[{"id":"...","amount":500000,
             "occurredAt":"2026-12-02T11:00:00+07:00","receiver":{"name":"Andi"}}] }],
  "total":1,"page":1,"pageSize":25 } }
```

---

### 3.8 Stok — `app/api/products/stock/*` (lihat §3.3) & opname

```jsonc
// POST /api/products/stock/adjustments (ADMIN+)
{ "reason":"opname akhir bulan", "adjustments":[ {"productId":"cmq1...","qtyBase":-12} ] }
// 201 { "ok":true, "data":{ "movements":[{"id":"...","productId":"cmq1...",
//       "type":"ADJUSTMENT","qtyDelta":-12,"balanceAfter":228}] } }
// setiap baris menghasilkan StockMovement + AuditLog STOCK_ADJUSTED

// GET /api/products/stock/report → semua role
// OWNER: + { "costValue": 2400000, "items":[{...,"costPrice":7500,"stockValue":1800000}] }
// ADMIN/KASIR: tanpa costPrice/stockValue
{ "ok":true, "data":{ "items":[{"productId":"cmq1...","sku":"MIE-001","name":"Indomie Goreng",
  "stockBase":240,"minStock":100,"unit":"PCS","belowMin":false}],
  "generatedAt":"2026-11-29T12:00:00+07:00" } }

// GET /api/products/stock/movements?productId=&from=&to= (ADMIN+)
{ "ok":true, "data":{ "items":[{"id":"...","type":"SALE","qtyDelta":-80,"balanceAfter":240,
  "refType":"Sale","refId":"6f1c...","note":null,"createdAt":"...","user":{"name":"Siti"}}] } }
```

---

### 3.9 Laporan — `app/api/reports`

| Method | Path | Akses | Catatan scope |
|--------|------|-------|---------------|
| GET | `/api/reports/sales?period=daily\|monthly&from=&to=&groupBy=cashier\|customer\|product` | ADMIN+; KASIR → `groupBy` dibatasi & data hanya miliknya (periode maks 1 hari) | |
| GET | `/api/reports/top-products?from=&to=` | ADMIN+ | produk terlaris |
| GET | `/api/reports/stock?from=&to=` | ADMIN+ | mutasi ringkas |
| GET | `/api/reports/profit?period=&from=&to=` | **OWNER** | laba/rugi |

```jsonc
// GET /api/reports/sales?period=daily&from=2026-11-01&to=2026-11-29&groupBy=cashier
{ "ok":true, "data":{
  "rows":[ {"key":"cmq4...","label":"Siti","transactionCount":31,"gross":8250000,
            "discount":100000,"net":8150000,"cash":6000000,"credit":2150000} ],
  "totals":{"transactionCount":54,"gross":14000000,"net":13850000,
            "cash":10000000,"credit":3850000} } }

// GET /api/reports/profit → OWNER ONLY
{ "ok":true, "data":{
  "rows":[ {"key":"cmq1...","label":"Indomie Goreng","qty":1240,"revenue":9920000,
            "cogs":9300000,"grossProfit":620000,"marginPct":6.25} ],
  "totals":{"revenue":14000000,"cogs":12100000,"grossProfit":1900000,"marginPct":13.57} } }
// ADMIN/KASIR → 403 PERMISSION_DENIED (bukan 200 kosong: tidak memberi isyarat struktur data)
```

---

### 3.10 Pengguna, Pengaturan, Audit — `app/api/users|settings|audit-logs` (semua **OWNER**)

```jsonc
// POST /api/users (OWNER)
{ "username":"kasir2","name":"Rina","role":"KASIR","password":"Kasir123!" }
// 201 { "ok":true,"data":{ "user":{ "id":"...","username":"kasir2","role":"KASIR",
//       "isActive":true,"mustChangePassword":true } } }
// 409 { code:"USERNAME_TAKEN" }

// POST /api/users/:id/reset-password (OWNER) { "password":"Baru123!" }
// PATCH /api/users/:id (OWNER) { "role":"ADMIN" | "isActive":false }
// GET  /api/settings → ALL (hanya key non-rahasia: store_name, receipt_header, global_discount)
// PATCH /api/settings (OWNER) { "settings":[{"key":"global_discount","value":"2"}] }
// GET  /api/audit-logs?action=&actorId=&from=&to=&page= (OWNER)
{ "ok":true, "data":{ "items":[{ "id":"...","action":"SALE_VOIDED",
  "actor":{"id":"cmq5...","name":"Andi","role":"ADMIN"},
  "entityType":"Sale","entityId":"6f1c...","ip":"192.168.1.5",
  "detail":"{\"reason\":\"salah input qty\",\"total\":915000}",
  "createdAt":"2026-11-29T12:31:00+07:00"}], "total":214,"page":1,"pageSize":50 } }
// Admin/Kasir → 403
```

---

### 3.11 Sync — `app/api/sync` (lihat §5 untuk alur lengkap)

| Method | Path | Akses | Keterangan |
|--------|------|-------|-----------|
| POST | `/api/sync/transactions` | ALL | batch idempoten dari IndexedDB |
| GET | `/api/sync/master?since=<iso>` | ALL | tarik perubahan master data utk cache offline |
| GET | `/api/sync/status?batchId=` | ALL | cek hasil batch (retry aman) |

---

### 3.12 Daftar error code (kontrak tunggal)

```
INVALID_CREDENTIALS · SESSION_EXPIRED · UNAUTHENTICATED
PERMISSION_DENIED · SCOPE_DENIED            // SCOPE_DENIED = role boleh, scope salah (mis. kasir lihat transaksi orang)
VALIDATION_ERROR · NOT_FOUND · SKU_TAKEN · BARCODE_TAKEN · USERNAME_TAKEN
MOQ_VIOLATION · STOCK_INSUFFICIENT · CREDIT_LIMIT_EXCEEDED · PAYMENT_EXCEEDS_REMAINING · SALE_NOT_TEMPO
ALREADY_EXISTS · ALREADY_VOIDED · PRICE_RECOMPUTED · SYNC_BATCH_INVALID
MAINTENANCE_MODE                             // 503, pesan generik non-MASTER; MASTER/Owner melihat pesan asli
INTERNAL
```

---

## 4. Desain RBAC

### 4.1 Sumber kebenaran: satu matriks di `lib/permissions.ts`

```ts
// lib/permissions.ts
export type Role = 'OWNER' | 'ADMIN' | 'KASIR' | 'MASTER';
export type Permission =
  | 'sale.create' | 'sale.view' | 'sale.view.self' | 'sale.void'
  | 'product.view' | 'product.create' | 'product.edit'
  | 'price.edit'                      // tier harga & harga khusus pelanggan
  | 'stock.view' | 'stock.in' | 'stock.adjust'
  | 'customer.view.transaction' | 'customer.view.full' | 'customer.edit'
  | 'receivable.view' | 'receivable.receive'
  | 'report.sales' | 'report.sales.self' | 'report.profit'
  | 'cost.view'                       // cost_price & margin
  | 'user.manage' | 'settings.manage' | 'audit.view'
  | 'maintenance.manage';             // toggle mode pemeliharaan (OWNER + MASTER)

const OWNER: Permission[] = [
  'sale.create','sale.view','sale.void','product.view','product.create','product.edit',
  'price.edit','stock.view','stock.in','stock.adjust',
  'customer.view.transaction','customer.view.full','customer.edit',
  'receivable.view','receivable.receive',
  'report.sales','report.profit','cost.view',
  'user.manage','settings.manage','audit.view','maintenance.manage',
];
const ADMIN: Permission[] = OWNER.filter(p =>
  !['cost.view','report.profit','user.manage','settings.manage','audit.view'].includes(p));
const KASIR: Permission[] = [
  'sale.create','sale.view.self','product.view','stock.view',
  'customer.view.transaction','report.sales.self',
];
// MASTER = OWNER minus data rahasia bisnis (modal & profit). Tetap memegang
// audit.view, user.manage, settings.manage, dan maintenance.manage.
const MASTER: Permission[] = OWNER.filter(p =>
  !['cost.view','report.profit'].includes(p));

export const PERMISSIONS: Record<Role, ReadonlySet<Permission>> =
  { OWNER: new Set(OWNER), ADMIN: new Set(ADMIN), KASIR: new Set(KASIR),
    MASTER: new Set(MASTER) };

export const has = (role: Role, p: Permission) => PERMISSIONS[role].has(p);
```

Pemetaan matriks requirement → permission (wajib persis):

| Requirement | Permission | Owner | Admin | Kasir |
|---|---|---|---|---|
| Transaksi jual & cetak dokumen | `sale.create` (+`sale.view.self`) | ✅ | ✅ | ✅ |
| Cek stok, cari produk, lihat harga jual | `product.view`, `stock.view` | ✅ | ✅ | ✅ |
| Piutang: laporan + terima bayar | `receivable.view`, `receivable.receive` | ✅ | ✅ | ❌ |
| Harga beli/modal/margin, laba | `cost.view`, `report.profit` | ✅ | ❌ | ❌ |
| Edit harga bertingkat & khusus | `price.edit` | ✅ | ✅ | ❌ |
| Master produk tambah/edit | `product.create`, `product.edit` | ✅ | ✅ | ❌ |
| Stok masuk/opname | `stock.in`, `stock.adjust` | ✅ | ✅ | ❌ |
| Data pelanggan untuk transaksi | `customer.view.transaction` / `customer.view.full`+`customer.edit` | ✅ full | ✅ full | ⚠️ transaksi |
| Edit/void transaksi | `sale.void` | ✅ | ✅ | ❌ |
| Laporan penjualan | `report.sales` / `report.sales.self` | ✅ | ✅ | ⚠️ miliknya |
| Manajemen user | `user.manage` | ✅ | ❌ | ❌ |
| Pengaturan & diskon global | `settings.manage` | ✅ | ❌ | ❌ |
| Audit log | `audit.view` | ✅ | ❌ | ❌ |
| Mode pemeliharaan (toggle) | `maintenance.manage` | ✅ | ❌ | ❌ |

Role **MASTER** (tambahan) = seluruh permission OWNER **kecuali** `cost.view` dan `report.profit`. Karena itu MASTER dapat mengelola pengguna/pengaturan/audit dan menyalakan pemeliharaan, tetapi **tidak** melihat harga modal/margin atau laporan laba. Hanya MASTER yang boleh membuat/mempromosikan MASTER; MASTER tidak bisa menurunkan/menonaktifkan dirinya sendiri, dan MASTER terakhir dilindungi.

### 4.2 Enforcement dua lapis

**Lapis 1 — `middleware.ts` (kasar, tanpa DB):**
Decode cookie `sid` = `base64(sessionId).hmac` dengan `SESSION_SECRET` (lib `jose`). Middleware hanya memastikan: cookie ada, HMAC valid, belum kedaluwarsa. Path-route rule wajib:
```ts
// urutan match — kasar saja, PENUH di lapis 2
const PUBLIC = ['/login', '/api/auth/login'];
const OWNER_ROUTES = ['/pengguna','/pengaturan','/audit','/laporan/laba',
                      '/api/users','/api/settings','/api/audit-logs','/api/reports/profit'];
```
Middleware **tidak** bisa query Prisma (runtime edge) → karena itu middleware tidak pernah jadi satu-satunya penghalang; ia hanya mempercepat 401.

**Lapis 2 — wajib di setiap route handler (`lib/api/guard.ts`):**
```ts
// app/api/sales/[id]/void/route.ts
const POST = guard({ permission: 'sale.void' }, async (req, ctx, session) => {
  const { reason } = await validate(req, voidSaleSchema);
  return ok(await saleService.voidSale({ saleId: ctx.params.id, reason, session }));
});

// guard(): resolve session dari tabel Session (cek revoked & expires)
//        → 401 UNAUTHENTICATED bila invalid
//        → cek mode pemeliharaan (SystemState):
//            active && role != MASTER && path tidak di allowlist
//              → 503 MAINTENANCE_MODE (body generik, tanpa reason/detail)
//        → has(session.role, permission) false → 403 PERMISSION_DENIED + AuditLog ACCESS_DENIED
//        → panggil handler dengan session yang sudah sah
```

**Urutan gate penting:** sesi → **pemeliharaan** → permission. Allowlist pemeliharaan (`/api/auth/me`, `/api/auth/logout`, `/api/maintenance`, `/api/health`) tetap berjalan agar klien dapat menampilkan layar generik dan OWNER dapat mematikan pemeliharaan. MASTER melewati gate dan tetap menerima pesan error asli untuk diagnosis; role lain hanya menerima pesan generik. State dibaca dengan cache singkat (~2 detik) agar tidak menambah satu query ke setiap request.
Server Components (halaman) memanggil `requireSession({ permission })` yang sama — halaman bukan jalur belakang. `RoleGate`/`usePermission` di UI **hanya** menyembunyikan menu (UX), bukan keamanan.

**Lapis 3 — scope row-level** (tiga kasus khusus Kasir):
```ts
// 1. riwayat transaksi  → WHERE createdBy = session.userId   (sale.view.self)
// 2. laporan penjualan   → WHERE createdBy = session.userId & range ≤ 1 hari
// 3. customer list       → proyeksi kolom terbatas (§4.3)
// pelanggaran scope (query eksplisit ?cashierId=<orang lain> oleh kasir) → 403 SCOPE_DENIED
```

### 4.3 Menyembunyikan `cost_price` — di serialisasi, bukan di UI

Prinsip: **query pun tidak pernah menarik kolom rahasia untuk role non-Owner.**

```ts
// lib/serialize/select.ts
// Kolom modal hanya bila pemanggil punya `cost.view` (hanya OWNER; MASTER/ADMIN
// dan KASIR tidak). Cek memakai permission, bukan nama role.
export const productSelect = (role: Role) => ({
  id:true, sku:true, name:true, barcode:true, isActive:true,
  stockBase:true, minStock:true, moqBase:true,
  baseUnit:{select:{code:true,name:true}},
  units:{select:{factor:true,isDefault:true,unit:{select:{code:true,name:true}}}},
  priceTiers:{select:{minQty:true,minQtyBase:true,priceAmount:true,
                      unit:{select:{code:true}}}},
  ...(has(role, 'cost.view') && { costPrice:true, lastCostPrice:true,
       supplier:{select:{id:true,name:true}}} ),   // <-- kolom rahasia
} satisfies Prisma.ProductSelect);

// lib/serialize/product.ts
export const toProductDto = (p: Product, role: Role) => {
  const base = { id:p.id, sku:p.sku, name:p.name, ... };
  if (has(role, 'cost.view')) return { ...base, costPrice:p.costPrice, lastCostPrice:p.lastCostPrice };
  return base;   // key tidak pernah ada — JSON.stringify tak punya apa-apa untuk disembunyikan
};
```
Begitu juga untuk DTO lain:
- `toSaleDto` → `items[].costPrice` & `profit` hanya `cost.view` (OWNER).
- `toCustomerDto` → `outstanding/riwayat` hanya untuk `customer.view.full`.
- `toPurchaseDto` → `unitCost/totalCost` hanya OWNER; untuk ADMIN hanya qty & tanggal.
- `toReportDto('profit')` → dipanggil hanya setelah `requirePermission('report.profit')`.
- **Wajib unit test**: `expect(JSON.stringify(dto(ADMIN))).not.toContain('costPrice')` untuk endpoint produk, sale, purchase, report.

### 4.4 Format AuditLog

```ts
// lib/services/audit.ts
export async function audit(input: {
  actor: SessionUser | null;      // null = akses sistem/tanpa login
  action: AuditAction;
  entityType: 'Sale'|'Product'|'Purchase'|'Customer'|'User'|'Session'|'Setting'|'Stock';
  entityId?: string;
  detail?: Record<string, unknown>;  // disimpan JSON.stringify, max 4KB
  ip?: string; userAgent?: string;
}) // INSERT saja — tidak pernah UPDATE/DELETE
```

| Kategori `action` | Siapa mencetak | Contoh `detail` |
|---|---|---|
| `LOGIN_SUCCESS`, `LOGIN_FAILED`, `LOGOUT` | sistem | `{username, reason?}` |
| `SALE_VOIDED`, `SALE_EDIT_ATTEMPT` | Admin/Owner | `{reason, total, items:[{name,qty}]}` |
| `PRICE_TIER_CHANGED`, `CUSTOMER_PRICE_CHANGED` | Admin/Owner | `{productId, before:[...], after:[...], reason}` |
| `COST_VIEWED`, `PROFIT_REPORT_VIEWED` | sistem (OWNER only) | `{report, from, to}` |
| `COST_ACCESS_DENIED`, `ACCESS_DENIED` | sistem | `{path, required, role}` |
| `RECEIPT_RECEIVED` (piutang) | Admin/Owner | `{saleId, amount, method}` |
| `STOCK_ADJUSTED`, `PURCHASE_RECEIVED` | Admin/Owner | `{productId, qtyDelta, balanceAfter, note}` |
| `USER_CREATED`, `USER_PASSWORD_RESET`, `USER_ROLE_CHANGED` | Owner | `{target, role}` |
| `SETTINGS_CHANGED` | Owner | `{key, before, after}` |

Akses log: `GET /api/audit-logs` — **OWNER saja** (403 untuk Admin/Kasir). Log disimpan di SQLite terpisah dari transaksi agar backup bisa di-snapshot harian.

### 4.5 Uji RBAC (otomatis, wajib lolos sebelum rilis)
1. **Matrix test** (`tests/rbac/matrix.test.ts`): loop semua permission × semua role → cocokkan dengan tabel §4.1. Matriks di requirement = fixture test.
2. **Endpoint test**: untuk tiap route, kirim request dengan 3 role → assert 200/403 sesuai matriks (helper table-driven).
3. **Leak test**: assert response body tiap endpoint tidak mengandung `costPrice|lastCostPrice|unitCost|totalCost|grossProfit` untuk ADMIN & KASIR.

---

## 5. Desain Offline Sync

### 5.1 Prinsip

1. **Satu lokasi, satu perangkat kasir utama** — sync berjalan satu arah dominan (client → server) plus tarikan master data.
2. **Append-only** — transaksi tidak pernah diedit retroaktif. Perbaikan = void + buat baru (dan void hanya dari server setelah sync).
3. **Client-generated UUID** untuk `Sale.id`, `Payment.id`, `Sale.code` → idempotency key alami; server tidak perlu sequence.
4. **Server tetap otoritatif** — saat sync, server menghitung ulang harga, memvalidasi MOQ, limit kredit, dan stok. Data client hanya jadi *niat*, bukan fakta.

### 5.2 IndexedDB (satu DB, 3 object store)

```ts
// src/hooks/idb.ts — DB "pos-grosir", version 2 (naik dari v1)
// store: 'queue'    keyPath 'localId'
//   { localId, kind: 'sale'|'payment', payload, createdAt, attempts,
//     lastError?, state: 'pending'|'sending'|'acked'|'failed' }
// store: 'master'   keyPath 'id'   → cache produk/tier/pelanggan/satuan utk offline lookup
// store: 'meta'     keyPath 'key'  → { key:'lastSyncAt', value }, { key:'deviceId' }
```

**Sanitasi cache wajib:** cache POS selalu berjalan dalam "mode POS" — `sanitizeProduct` menyusun ulang DTO hanya dari field aman sehingga `costPrice`/`lastCostPrice`/`unitCost`/`profit`/`margin`/`supplier` **tidak pernah** masuk IndexedDB, untuk role mana pun (termasuk OWNER). Saat upgrade ke v2, cache lama (format v1) dibersihkan agar sisa field sensitif dari versi sebelumnya tidak tertinggal. Halaman kasir sendiri identik antar role; pembeda data modal sepenuhnya ditegakkan server-side lewat `cost.view`.

`enqueue(kind, payload)` → simpan + `state:'pending'` → panggil `flush()`.
Setiap transaksi kasir yang dibuat offline juga **langsung di-commit ke cache lokal** (`master`/snapshot riwayat) agar tampil di riwayat kasir tanpa menunggu sync.

### 5.3 Pembentukan ID & nomor (client)

```ts
// lib/utils/id.ts
saleId   = crypto.randomUUID()                  // idempotency key
paymentId= crypto.randomUUID()
deviceId = localStorage.posDeviceId ??= crypto.randomUUID()
code     = `TRX-${yyyymmdd(occurredAt)}-${deviceId.slice(0,4).toUpperCase()}${seq(4)}`
// contoh: TRX-20261129-3F2A8C01
// seq = counter lokal per hari (di 'meta'), 4 hex → kolisi praktis nol di 1 lokasi.
// Tidak ada sequence server ⇒ tidak ada sales yang tidak bisa dicetak saat offline.
```

### 5.4 Endpoint batch — `POST /api/sync/transactions`

```jsonc
// req  (Header opsional: "Idempotency-Key": <batchId>)
{ "batchId":"b7c1e2aa-...", "deviceId":"3f2a8c01-...", "items":[
  { "localId":"6f1c9a7e-...", "kind":"sale",    "payload": { /* SaleInput persis §3.6 */ } },
  { "localId":"9a3d0b11-...", "kind":"payment", "payload": { /* PaymentInput persis §3.6 */ } }
] }

// resp 200 — SELALU 200 per batch (per item statusnya masing-masing)
{ "ok":true, "data":{ "batchId":"b7c1e2aa-...", "serverReceivedAt":"2026-11-29T14:02:11+07:00",
  "results":[
    { "localId":"6f1c9a7e-...", "status":"created",  "saleId":"6f1c9a7e-...", "code":"TRX-20261129-3F2A8C01" },
    { "localId":"9a3d0b11-...", "status":"duplicate","saleId":"9a3d0b11-...", "message":"sudah pernah diterima" },
    { "localId":"aa11bb22-...", "status":"recomputed","saleId":"aa11bb22-...",
      "serverTotal":915000,"clientTotal":900000,
      "warning":"harga dihitung ulang oleh server" },
    { "localId":"cc33dd44-...", "status":"conflict", "code":"STOCK_INSUFFICIENT",
      "message":"Stok Indomie Goreng tersisa 40 pcs", "retryable":false, "saleId":"cc33dd44-..." },
    { "localId":"ee55ff66-...", "status":"rejected", "code":"SESSION_EXPIRED",
      "message":"Sesi berakhir, silakan login ulang", "retryable":true }
  ] } }
```

`status` — kontrak tetap:

| status | arti | aksi client |
|---|---|---|
| `created` | masuk, stok & piutang sudah diproses | hapus dari `queue`, tandai `acked` |
| `duplicate` | UUID sudah pernah diproses (retry/re-kirim) | hapus dari `queue` (sukses) |
| `recomputed` | diterima, total diganti hitungan server | perbarui snapshot lokal, tampilkan toast koreksi harga |
| `conflict` | diterima sebagai catatan bermasalah (mis. stok minus) | pindah ke **antrean review** (lihat 5.6), jangan hapus |
| `rejected` | gagal validasi/izin | `retryable:false` → kunci, minta input ulang/tindakan user |
| `failed transport` | jaringan putus | biarkan `pending`, backoff retry |

**Pemrosesan server (satu transaksi DB per item):**
1. `SELECT id FROM Sale WHERE id = ?` → sudah ada → balas `duplicate` (tanpa efek samping).
2. `validate` Zod → gagal → `rejected`.
3. Cek session aktif; `occurredAt` tidak boleh > 24 jam ke depan / > 90 hari ke belakang (clock skew).
4. **Recompute** `resolvePrice()` dari tier & harga khusus + validasi MOQ, limit kredit, stok → selisih total = `recomputed`.
5. Insert `Sale` + `SaleItem` (snapshot `costPrice` dari server, **bukan** dari client) + `Payment(kind:'SALE')` + `StockMovement` + `AuditLog(source:OFFLINE)` bila `paymentType==='TEMPO'` → `dueDate`.
6. Commit; balas status di atas.

Batch diproses **berurutan sesuai `occurredAt`** agar stok tidak berubah urutan secara aneh.

### 5.5 Loop sinkronisasi di client

```
trigger: navigator.onLine === true
       | window 'online'
       | Background Sync (SW) → postMessage ke window
       | sukses sync sebelumnya (drain berikutnya, delay 5s → 10s → 30s → 60s max)

flush():
  ambil max 20 item state='pending' urut createdAt
  set state='sending' (agar tab lain tidak mengirim dobel — cek 'navigator.locks')
  POST /api/sync/transactions
  utk tiap result:
    created|duplicate → hapus dari queue, catat 'acked'
    recomputed → update cache, hapus dari queue
    conflict → state='failed', reason=code, masuk UI 'antrean perlu review'
    rejected + retryable:false → state='failed' + banner utk kasir
    transport error → state='pending', attempts++, backoff
  jika masih ada pending → jadwal flush berikutnya
```

UI status sync (topbar): `● Tersinkron` / `● Offline — 3 transaksi menunggu` / `● Perlu review 1` — dengan halaman `/kasir/sync` berisi daftar antrean, tombol *Coba lagi*, dan detail pesan conflict.

### 5.6 Resolusi konflik (aturan tegas)

| Skenario | Aturan |
|---|---|
| Duplikat (retry ganda, tab ganda) | UUID unik → server balas `duplicate`, efek samping nol. |
| Stok offline melewati stok server | Tidak dibuang: tetap tercatat sebagai `conflict/STOCK_INSUFFICIENT` dengan **stok boleh minus** + `AuditLog(STOCK_NEGATIVE_FROM_OFFLINE)`. Admin/Owner memutuskan: koreksi stok (opname) atau void transaksi. Lebih baik stok aneh daripada penjualan hilang. |
| Harga berubah di server selama offline | Server menang (`recomputed`) — mencegah manipulasi harga & selisih kas. Kasir melihat selisih di UI. |
| Edit/void transaksi offline | **Tidak didukung** (append-only). Setelah online, void dilakukan lewat endpoint normal oleh Admin/Owner. |
| Session kedaluwarsa saat sync | `rejected/SESSION_EXPIRED` → queue **tetap** di IndexedDB, paksa login ulang lalu flush lagi. Data tidak hilang. |
| 2 device kasir, stok sama | Skenario langka di 1 lokasi; bila terjadi, penomoran tidak bentrok (per-device), stok minus masuk review queue. |
| Server menerima batch kedua setelah queue dibersihkan | `duplicate` → aman. |

### 5.7 Master data offline (`GET /api/sync/master?since=<iso>`)
Balasan `{ products[], customers[], units[], priceTiers[], deleted:[ids], serverTime }` → tulis ke store `master`, agar kasir bisa mencari SKU/barcode & memakai harga terbaru tanpa jaringan. Setiap login & setiap flush sukses (sehari ≥1×), tarik incremental. Full refresh bila server bilang `reset:true` (mis. setelah import).
`GET /api/sync/status?batchId=` → hasil batch (dipakai saat resume tab).

### 5.8 Hal yang TIDAK didukung offline (batas eksplisit, dokumentasikan ke user)
- Terima bayar piutang (butuh data terpusat) → tombol nonaktif offline.
- Cetak ulang dari server — cetak tetap bisa karena snapshot transaksi sudah lokal.
- Manajemen user, pengaturan, laporan laba.
- Sinkronisasi dua arah master data (produk diedit offline = tidak bisa; edit hanya saat online).

---

## 6. Desain Cetak

Tiga view di rute terpisah (`app/cetak/**`) dengan **layout sendiri** — tanpa sidebar/topbar, data diambil server-side, tombol aksi memanggil `window.print()`. Print CSS di blok `<style>` per halaman (atau `globals.css` bagian `@media print`) sehingga tidak tergantung Tailwind saat dicetak.

| Dokumen | Rute | Kertas | Gaya |
|---|---|---|---|
| Faktur | `/cetak/faktur/[saleId]` | A4 portrait, margin 12mm | tabel bordir tipis, kop toko, terbilang |
| Surat jalan | `/cetak/surat-jalan/[saleId]` | A4 portrait, margin 12mm | tanpa harga — hanya qty & barang, kolom tanda tangan |
| Struk | `/cetak/struk/[saleId]` | 58mm & 80mm (`?w=80`), margin 0 | plain text, monospace, tanpa warna/warna hitam-putih |

**Mekanisme:**
```css
@page { size: A4; margin: 12mm; }              /* faktur & surat jalan */
@page { size: 80mm auto; margin: 4mm 0; }      /* struk thermal */
@media print { .no-print{display:none} a[href]:after{content:none} }
/* struk: semua teks hitam, background transparent, font 12px monospace,
   baris pemisah pakai karakter '-' (ramah ESC/POS text-only), tabel tanpa border */
```
- Tombol `window.print()` + `onafterprint` → kembali ke halaman detail & `PATCH /api/sales/:id/print-count` (watermark `CETAK ULANG #2` di sudut dokumen, dicetak hanya bila `printCount > 0`).
- Akses: halaman cetak memuat data lewat `saleService.getForPrint(id, session)` → tetap menerapkan RBAC (kasir hanya transaksinya sendiri) dan tidak pernah menampilkan `costPrice`/margin di dokumen mana pun.
- Scanner & tombol aksi disembunyikan di print (`no-print`); auto-focus tidak aktif saat print.
- Struk disiapkan agar bisa ditempel ke printer ESC/POS apa pun lewat "Print to PDF / Print bawaan browser" — karena hanya teks + tabel sederhana, hasil browser print ke printer thermal (driver generic text) tetap rapi; tidak butuh library ESC/POS berbayar.
- Panggilan cetak dari UI: `window.open('/cetak/faktur/<id>', '_blank')` → tunggu `load` → `print()` otomatis (opsional, dengan tombol "Cetak sekarang" sebagai fallback pop-up-blocked).

---

## 7. Seed Data (`prisma/seed.ts`)

Dijalankan `npm run seed`. Idempoten (upsert by key). Password dari `SEED_OWNER_PASSWORD` env (default dev `Owner123!`) — `mustChangePassword:true` agar dipaksa ganti saat login pertama.

### 7.1 Pengguna
| username | nama | role | password awal | catatan |
|---|---|---|---|---|
| `owner` | Pak Budi | OWNER | `Owner123!` | satu-satunya akses laba/user/pengaturan/audit |
| `admin` | Andi | ADMIN | `Admin123!` | stok, harga, piutang |
| `kasir1` | Siti | KASIR | `Kasir123!` | transaksi & cetak |

### 7.2 Satuan
| code | nama | factor (ke dasar) |
|---|---|---|
| PCS | Pcs | 1 |
| LUSIN | Lusin | 12 |
| BOX | Box | 24 |
| KARTON | Karton | 100 |
| KG | Kilogram | 1000 *(dasar berat = gram)* |

> Catatan: satuan dasar produk ditentukan per produk (`baseUnitId`); bobot/gelap disimpan sebagai **gram** agar semua qty integer (ADR-2).

### 7.3 Produk contoh (grosir)
| SKU | Nama | barcode | dasar | unit | tier (harga per unit) | MOQ | costPrice (owner) | minStok |
|---|---|---|---|---|---|---|---|---|
| MIE-001 | Indomie Goreng | 8992387001 | PCS | LUSIN:12, KARTON:40 | ≥1 pcs 10.000 · ≥12 pcs 110.000/lusin · ≥40 pcs 380.000/karton | 1 | 7.500 | 100 |
| MNY-002 | Minyak Goreng 2L | 8992387002 | PCS | KARTON:6 | ≥1 pcs 33.000 · ≥6 pcs 190.000/karton | 1 | 28.000 | 50 |
| GUL-003 | Gula Pasir 1kg | 8992387003 | PCS | KARTON:10 | ≥1 pcs 17.500 · ≥10 pcs 165.000/karton | 1 | 15.000 | 60 |
| BRK-004 | Beras Premium 5kg | 8992387004 | PCS | KARTON:4 | ≥1 pcs 72.000 · ≥4 pcs 275.000/karton | 1 | 64.000 | 30 |
| TEH-005 | Teh Celup 25s | 8992387005 | PCS | LUSIN:12, KARTON:48 | ≥1 pcs 12.000 · ≥12 pcs 135.000/lusin · ≥48 pcs 520.000/karton | 1 | 9.500 | 80 |

`stockBase` diisi dari `Purchase` seed + `StockMovement type=INITIAL` agar kartu stok punya baris awal.

### 7.4 Pelanggan
| code | nama | limit piutang | tempo | harga khusus |
|---|---|---|---|---|
| CUST-001 | Toko Berkah | Rp5.000.000 | 30 hari | MIE-001 KARTON → Rp360.000 |
| CUST-002 | Warung Maju | Rp2.000.000 | 14 hari | MNY-002 KARTON → Rp185.000 |
| CUST-003 | Grosir Jaya | Rp0 (tunai saja) | 0 | — |

### 7.5 Supplier & pengaturan
- Supplier: `PT Sumber Pangan`, `CV Toserba Distribusi` (dipakai `Purchase` seed).
- Setting: `store_name` "Toko Grosir Sejahtera", `store_address`, `receipt_header` ("Terima kasih sudah berbelanja"), `global_discount` "0", `thermal_width` "80".
- `Purchase` contoh: SM-20261128-001 (10 KARTON MIE-001 @ Rp375.000) → menghasilkan `StockMovement PURCHASE`.
- **Tidak** ada transaksi jual/audit fake di seed produksi; contoh penjualan hanya dibuat jika `SEED_DEMO=1`.

---

## 8. Technical Decisions (ADR ringkas)

| # | Keputusan | Alternatif yang ditolak | Alasan |
|---|---|---|---|
| **ADR-1** | **Modular monolith Next.js** — satu app, batas modul di lapisan `lib/*`, bukan di deploy | Microservices; Laravel+Vue terpisah; monorepo 2 app (API + web) | Satu tim, 2–4 minggu, budget nol: satu `build`, satu deploy, satu DB. Modul dipisah lewat folder + aturan dependensi sehingga kalau nanti perlu, jalur `sale` bisa dipecah tanpa menulis ulang kontrak HTTP yang sudah distabilkan di §3. |
| **ADR-2** | **Uang = `Int` Rupiah, qty = `Int` satuan dasar** (berat disimpan gram) | `Decimal`, `Float`, simpan desimal | SQLite + Prisma `Decimal` rawan beda perilaku dan presisi; Rupiah tanpa desimal sehingga integer sempurna, nol risiko floating-point pada total faktur. Semua perhitungan dibulatkan sekali di `lib/domain/money.ts` (`Math.round`) — keputusan ini juga menghapus kekhawatiran konversi satuan pecahan. |
| **ADR-3** | **Enum = String + union TS + Zod**, bukan blok `enum` Prisma | Pindah PostgreSQL sejak hari pertama; tulis enum lalu migrasi | Prisma/SQLite tidak mendukung `enum`. String + validasi Zod memberi hasil identik di lapisan API, tanpa menunda rilis. Jalur upgrade: di PostgreSQL cukup `ALTER TYPE`/`using` pada kolom tersebut karena nilai sudah konsisten huruf besar — tidak ada perubahan application code. |
| **ADR-4** | **Skala satuan global di `Unit` + faktor per produk di `ProductUnit`** | Faktor konversi sepenuhnya bebas per produk; alias satuan per produk | Konversi lintas transaksi/laporan jadi deterministik (1 KARTON ≠ 12 pcs pernah jadi bug klasik), sementara faktor per produk tetap ada untuk beda kemasan. Dua level ini cukup untuk grosir tanpa schema berlapis. |
| **ADR-5** | **Session table + opaque token di cookie HttpOnly**, HMAC diverifikasi di middleware, bcrypt (`bcryptjs`) untuk password | NextAuth/Auth.js; JWT tanpa tabel (stateless murni); provider eksternal | Butuh logout/pencabutan sesi segera & daftar sesi (audit), yang tidak bisa dilakukan JWT murni. `bcryptjs` murni JS — tanpa native build di server murah/berbagi hosting. Tanpa provider eksternal = nol biaya & nol ketergantungan. |
| **ADR-6** | **Kasir menerima `creditAvailable` (turunan limit − utang), bukan riwayat piutang** | Kasir dapat total utang penuh; kasir hanya dapat boolean | Syarat menyebut "limit" untuk kasir saat transaksi, dan tanpa angka sisa limit dia tidak bisa memutuskan tempo yang sah. Angka turunan tidak membocorkan riwayat/identitas tunggakan. *Jika Owner menganggapnya terlalu luas, ganti menjadi `canTakeCredit: boolean` — satu baris di serializer.* |
| **ADR-7** | **Server selalu menghitung ulang harga** (`recomputed`) | Percaya harga client; simpan `total` dari client lalu validasi | Selain mencegah manipulasi harga dari perangkat yang jaringannya bisa disusupi, ini juga menyelesaikan kasus "produk diubah saat kasir offline" dengan satu aturan tunggal. Client tetap menghitung untuk preview/UX; divergensi dilaporkan, bukan ditolak. |
| **ADR-8** | **UUID client + append-only** sebagai mekanisme duplikasi | Sequence server (auto-increment) + status `pending` yang diedit | Ini inti offline-first: transaksi tetap bisa diberi nomor & dicetak saat mati listrik, dan retry ganda tidak pernah menggandakan penjualan karena `Sale.id` unik. Append-only membuat resolusi konflik jadi semantik sederhana (duplikat / diterima / perlu review) tanpa merging dua versi data. |
| **ADR-9** | **Ledger `StockMovement` sebagai sumber kebenaran + kolom cache `stockBase`** | Kolom `stock` saja; agregasi SUM(setiap baca) | Kartu stok & mutasi adalah requirement, jadi ledger wajib ada. Saldo di-cache agar baca kasir O(1), diupdate dalam transaksi DB yang sama dengan gerakannya — konsistensi didapat dari "selalu tulis lewat `stockService`", bukan trigger DB yang tidak portable. |
| **ADR-10** | **Piutang diturunkan dari `Sale(paymentType=TEMPO)` + `Payment`** (tanpa tabel `Receivable`) | Tabel `Receivable` sendiri | Satu transaksi = satu sisa tagihan; sisa = `total − Σ Payment` (materialisasi `remaining` boleh ditambahkan bila query lambat). Menghindari triple-write yang gampang tidak sinkron. `dueDate` disimpan di `Sale` karena dihitung saat transaksi dari limit tempo pelanggan. |
| **ADR-11** | **Filter role di `select` + `toXxxDto()`** | `@hide`/interceptor response; bypass Prisma di semua tempat; sembunyikan di komponen UI | Pertahanan terdalam: kolom rahasia **tidak pernah masuk memori response**, sehingga tidak mungkin bocor lewat JSON stringify, log, atau komponen yang lupa `v-if`. Klausa select bersama membuat query tetap murah (kolom modal tidak diambil sama sekali untuk Admin/Kasir). |
| **ADR-12** | **Server component memanggil service langsung; API route hanya untuk client-component & sync** | Semua data lewat `fetch('/api/...')` dari client | Menghindari duplikasi aturan bisnis & dua jalur otorisasi. Kontrak API tetap lengkap (§3) karena dipakai kasir UI, sync, dan integrasi mendatang. |
| **ADR-13** | **Halaman cetak terpisah di `/cetak/**` dengan `@page` sendiri** | `react-to-print`, PDF generator (puppeteer), library ESC/POS berbayar | Print adalah kebutuhan paling sensitif biaya: browser print A4 + view teks 80mm bekerja di semua OS tanpa dependensi berat (puppeteer ~300MB) dan tetap cocok untuk printer thermal via driver teks bawaan. Layout terpisah juga menghilangkan sidebar/JS kasir dari hasil cetak. |
| **ADR-14** | **Batch sync satu endpoint dengan status per item** | Satu endpoint per transaksi; webhook; message queue | Mengurangi round-trip saat koneksi kembali (mis. 30 transaksi malam = 1 request), sekaligus memberi hasil per item tanpa butuh infra antrian. Idempoten berarti retry boleh agresif. |

**Jalur upgrade SQLite → PostgreSQL** (dijalankan saat jumlah perangkat > 3 atau kebutuhan multi-situs):
1. `datasource.provider = "postgresql"` + `DATABASE_URL` → `prisma migrate deploy`.
2. Konversi String → `enum` native: `ALTER TYPE` + `USING` (nilai sudah konsisten, lihat ADR-3).
3. `Int` tetap `INTEGER` (Rp & qty) — tidak ada perubahan aplikasi.
4. Naikkan `max_connections`, ganti `db.ts` singleton dengan pool bawaan Prisma; perubahan bersifat infrastruktur saja karena tidak ada kode yang tahu provider.

---

## 9. Risiko (yang memburuk saat skala naik)

| # | Risiko | Gejala saat tumbuh | Mitigasi awal |
|---|---|---|---|
| R1 | **SQLite single-writer** — WAL bagus untuk 1–2 proses, tapi menulis stok+sale+payment dalam 1 transaksi mengunci DB | "Database is locked" saat 2 perangkat kasir menulis bersamaan | `busy_timeout=5000` + WAL; transaksi dibuat sesingkat mungkin; siapkan jalur ke PostgreSQL (ADR-3) begitu >2 perangkat. |
| R2 | **Konflik stok offline menumpuk** | Saldo minus makin banyak, kasir cuek dengan warning | Dashboard review queue harian (wajib dibuka Admin setiap awal shift) + laporan `STOCK_NEGATIVE_FROM_OFFLINE` di AuditLog. |
| R3 | **Drift permission** — route baru dibuat tanpa `permission` | Kebocoran data rahasia diam-diam | Enforce lewat wrapper `guard()` (default deny), lint rule: setiap file di `app/api/**` wajib memakai `guard`, + matrix & leak test CI (§4.5). |
| R4 | **Biaya query laporan** — laporan laba harus join `SaleItem.costPrice` untuk ribuan baris | Laporan bulanan makin lambat | Materialisasi ringkasan harian (tabel agregat atau view) saat >50k baris; sementara index `(occurredAt)` + `(createdBy, occurredAt)` sudah cukup. |
| R5 | **Audit log tumbuh tak terbatas & bisa dipakai untuk menyamarkan jejak** | Tabel ratusan ribu baris, pencarian lambat | Rollup bulanan ke file/arsip + index `createdAt`; log hanya-append (tanpa hapus) dijaga `Restrict`. |
| R6 | **Service worker menyajikan data master basi** | Harga lama tampil setelah admin mengubah tier | Cache shell only (aset) untuk `sw.js` dengan `CACHE_VERSION = "pos-grosir-v7"` (naikkan versi setiap rilis agar cache lama dibuang); data master selalu dari IndexedDB + tarikan `sync/master` — jangan pernah cache `GET /api/**` di Cache API. |
| R7 | **Clock perangkat meleset** | `occurredAt` aneh, laporan harian meleset | Validasi skew di sync (§5.4), tampilkan jam server di UI, jadwal kerja dihitung dari zona toko (Asia/Jakarta) eksplisit. |
| R8 | **Barcode scanner HID vs keyboard biasa** | Input ganda/pertama terpotong, produk salah | Listener global `keydown` (capture) yang hanya aktif saat fokus bukan `input`/`textarea`/`select`/`contenteditable`; jeda antar-ketikan ≤50 ms menandai input scanner, commit saat `Enter`, kode minimal 4 karakter, dedupe 500 ms; listener nonaktif saat modal kamera/pembayaran/produk/pelanggan atau struk terbuka. Normalisasi/validasi di `src/lib/barcode.ts`; kamera lewat `CameraScanner.tsx` (`BarcodeDetector`, fallback lazy `@zxing/browser`), hasil akhirnya tetap `GET /api/products/barcode/:code`. |
| R9 | **Backup & kehilangan file DB** | SD card/hosting rusak = seluruh riwayat hilang | Cron harian `sqlite3 ... ".backup"` + salin ke 2 lokasi (disk lokal + cloud gratis), dicek otomatis: bila backup gagal → AuditLog + banner Owner. |
| R10 | **Perilaku print berbeda antar browser/OS** | Faktur terpotong, struk melebar | Print view minimalis (sedikit CSS), tombol preview ukuran kertas, preferensi `thermal_width` 58/80mm, uji coba fisik di 2 printer sebelum rilis. |
| R11 | **Nomor faktur client-generated** berirama dengan penghapusan data manual | Kode ganda jika ada intervensi manual DB | Unique index `Sale.code` + deteksi kolisi saat sync (`ALREADY_EXISTS`), kebijakan: koreksi selalu lewat void, tidak pernah hapus baris. |
| R12 | **Satu Owner sebagai satu-satunya akses audit** | Sangat bergantung 1 akun — lupa password = log terkunci | Reset password Owner lewat `prisma` CLI/seed ulang (didokumentasikan di DEPLOY.md), plus perintah `npm run audit:export`. |
| R13 | **Satu angka `creditAvailable` menjadi andalan kasir** | Kasir menyetujui tempo melebihi risiko yang terlihat di laporan | Papan ringkas piutang harian untuk Admin + notifikasi `CREDIT_LIMIT_EXCEEDED` yang menjelaskan sisa limit. |

---

## 10. Checklist kontrak untuk pengerjaan paralel

- **Backend** membangun: `prisma/seed` → `lib/domain` (pricing/units/moq) → `lib/rbac` + `serialize` → `lib/services/*` → `app/api/*` (Zod + `guard()`), dengan endpoint §3 sebagai definisi selesai.
- **Frontend** membangun: tipe `src/types/api.ts` dari §3 (bisa digenerate manual) → halaman per modul §1 → `lib/offline` → print views §6.
- **Titik integrasi tunggal:** bentuk JSON di §3 (tidak ada endpoint yang berubah bentuk tanpa memperbarui dokumen ini), daftar `error.code` §3.12, dan `Permission` list §4.1.
- **Definition of done per endpoint:** matriks §4.1 lolos · leak test §4.3 lolos · response mengikuti envelope §3.1.
