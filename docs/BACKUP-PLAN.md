# Backup Plan — POS Grosir MVP

> Dokumen arsitektur/operasional. Spesifikasi ini mengikuti paket **"default aman"** yang disetujui Owner pada **30 Nov 2026**; terimplementasi. Status operasional per **5 Des 2026**: **cron jam operasional aktif via crontab user** (hourly 08:00–20:00 WIB + healthcheck 20:30, wrapper di `/home/ferrymorrisey/.local/bin/`), **offsite Google Drive aktif** dengan readback hash identik, **drill RPO/RTO LULUS terukur**. Masih menunggu Owner: notifikasi eksternal, crontab di luar jam operasional, `APP_ORIGIN`/`ALLOWED_ORIGINS`, client_id rclone sendiri. Perlakukan dokumen ini sebagai kontrak target, **bukan bukti bahwa produksi sudah siap**.
> Berlaku untuk: Next.js 15 App Router + TypeScript + Prisma + SQLite + PWA offline-first.  
> Zona waktu operasi: `Asia/Jakarta`.

## 1. Tujuan & Target

### Target pemulihan

| Metrik | Target | Definisi operasional | Status saat ini |
|---|---:|---|---|
| **RPO** | ≤ 1 jam | Kehilangan data maksimal setara 1 jam transaksi terakhir yang sudah tersinkron ke server. Direncanakan lewat snapshot hourly pada jam operasi. | **Tercapai pada jam operasional** — cron hourly 08:00–20:00 WIB aktif (13 run/hari) → maks 1 jam. Di luar jam operasi (20:00–08:00) RPO efektif bisa ~12 jam karena crontab malam belum dipasang (menunggu Owner). |
| **RTO** | ≤ 30 menit | Dari insiden terdeteksi hingga layanan POS dapat melayani kasir lagi dengan data terverifikasi. | **LULUS — drill terukur 5 Des 2026**: backup 1,11 s; restore 1,06 s; gabungan ~2,17 s ≤ 1800 s. |

> Angka drill di atas berasal dari restore drill 5 Des 2026 (laporan: `/home/ferrymorrisey/pos-backups/drill-report.txt`, di luar repo; ciphertext 28086 byte; rowCounts Sale=5 Product=6 Customer=3 AuditLog=64). RPO/RTO tetap target desain yang wajib diuji ulang berkala — jangan melaporkan angka ini tanpa menyebut tanggal drill.

### Asumsi jam operasional

- Toko beroperasi **08:00–20:00 WIB**, Senin–Minggu (sesuaikan jika berubah).
- Snapshot hourly berjalan setiap jam pada jam operasi via crontab user; daily/weekly/monthly belum ada di crontab aktif (§7).
- Di luar jam operasi, RPO efektif menjadi jarak ke daily/last hourly sukses (bisa ~12 jam; crontab malam menunggu keputusan Owner).
- Restore drill dilakukan di lingkungan terisolasi (DB temporer), bukan langsung menimpa produksi.

### Prinsip

- Backup adalah **data rahasia Owner** karena mengandung `costPrice`, `lastCostPrice`, `unitCost`, `profit`, `margin`, data pelanggan, dan audit log.
- Backup harus **terverifikasi**, bukan hanya "file ada": checksum, manifest, dan readback offsite bagian dari kontrak.
- **Semua artefak yang dipublikasikan adalah ciphertext `age`.** Tidak ada pengecualian restore berbasis plaintext.
- Backup offline browser **bukan** backup server.

## 2. Scope Backup

### Termasuk

| Item | Contoh/path | Catatan |
|---|---|---|
| Database SQLite produksi | `/home/ferrymorrisey/pos-grosir/prisma/dev.db` (rekomendasi) | Sumber kebenaran transaksi, stok, piutang, audit. Bukan artefak backup. |
| Snapshot ciphertext lokal | `hourly/pos-YYYYMMDD-HHMMSS.db.gz.age`, `daily/...`, `weekly/...`, `monthly/...` | Satu-satunya bentuk snapshot yang dipublikasikan di direktori backup; dienkripsi dengan `age` sebelum publish. |
| Symlink ciphertext | `latest.db.gz.age`, `previous.db.gz.age` | Keduanya adalah symlink yang **targetnya ciphertext** `.db.gz.age`, bukan file/tautan ke `.db` plaintext. |
| Sidecar checksum | `pos-YYYYMMDD-HHMMSS.db.gz.age.sha256` | Dibuat dan diverifikasi. Format wajib: `<hash>  <basename>` (dua spasi), mis. `<sha256>  pos-20261130-080000.db.gz.age`. |
| Snapshot ciphertext offsite | object storage / flashdisk berisi `*.db.gz.age` | Salinan terpisah dari ciphertext lokal, bukan plaintext. |
| File statis bisnis | `public/logo*`, template struk/logo toko yang dikustom | Hanya aset bisnis yang tidak bisa diregenerasi mudah. |
| Manifest backup | `manifest.json` per snapshot | Metadata verifikasi dan audit restore. |
| Daftar schema/migrasi | hash `prisma/schema.prisma`, daftar `prisma/migrations/*` | Untuk memastikan snapshot cocok dengan versi aplikasi. |
| Checksum | SHA-256 file DB/ciphertext | Deteksi korupsi/tamper; sidecar diverifikasi sebelum dekripsi/promosi. |
| Status kesehatan | `backup-status.json`, `backup.log` | Monitoring operasional, dibaca `npm run backup:healthcheck`. |

### Tidak termasuk (eksklusi eksplisit)

| Item | Alasan |
|---|---|
| `.env`, `.env*.local` | Berisi secret; **tidak ikut backup by default**. |
| `node_modules/`, `.next/`, cache build | Bisa diregenerasi dari source/dependency lock. |
| `prisma/test.db`, `prisma/test.db-journal` | Data test, bukan produksi. |
| File temporer, `.tmp`, partial upload | Risiko korupsi/incomplete state. `.tmp` dibersihkan saat sukses **dan** gagal; artefak stale > 24 jam disapu (§3). |
| **Plaintext `.db`/`.gz` di direktori backup final** | `hourly/`, `daily/`, `weekly/`, `monthly/`, `latest.db.gz.age`, `previous.db.gz.age` hanya boleh berisi ciphertext, manifest, checksum, log, dan status. Plaintext `.db`/`.gz` hanya ada di `.tmp` saat pembuatan dan dihapus di `finally`. |
| **Plaintext `.db`/`.gz` di cloud, flashdisk, atau target symlink** | Berlaku sama seperti direktori lokal: offsite hanya menerima `.db.gz.age`. |
| **Antrean offline PWA / IndexedDB browser** | Tersimpan di perangkat kasir, bukan di server; backup server tidak menangkap transaksi belum tersinkron. |
| Kunci enkripsi privat/passphrase | Hanya dari env proses/password manager; tidak di repo, `.env`, atau direktori backup. Lihat [BACKUP-KEY-RUNBOOK.md](./BACKUP-KEY-RUNBOOK.md). |

### Catatan migrasi Prisma

- Dev saat ini memakai `prisma db push`; `_prisma_migrations` mungkin belum menjadi baseline di DB dev/test.
- **Produksi wajib punya baseline migrasi** sebelum mengandalkan `prisma migrate deploy`.
- Rencana produksi:
  1. Bekukan schema release.
  2. Buat baseline migration yang merepresentasikan state produksi.
  3. Tandai baseline sebagai applied pada DB produksi yang sudah ada (`prisma migrate resolve --applied <migration>`) saat cutover terkontrol.
  4. Setelah baseline, semua perubahan schema lewat migration baru + `prisma migrate deploy`.
- Backup manifest harus mencatat `prismaSchemaHash` dan daftar migration yang diketahui saat snapshot dibuat.

## 3. Metode Snapshot Konsisten

### Metode yang direkomendasikan

Gunakan **SQLite online backup API** melalui `sqlite3 .backup` atau `VACUUM INTO`, lalu **gzip + enkripsi `age`**, baru publikasi ciphertext secara atomik. **Jangan** menggunakan `cp`, `rsync` mentah, atau copy file `.db` saat WAL aktif.

Pilihan utama: `VACUUM INTO`

```bash
# Contoh konseptual — jangan dijalankan sembarangan di produksi tanpa prosedur
set -euo pipefail
umask 077
BASE="/home/ferrymorrisey/pos-backups/.tmp/pos-20261130-080000"
DST="/home/ferrymorrisey/pos-backups/hourly/pos-20261130-080000.db.gz.age"
RECIPIENT="age1...recipient..."

# 1. Plaintext HANYA di .tmp
sqlite3 "/home/ferrymorrisey/pos-grosir/prisma/dev.db" "PRAGMA busy_timeout=5000; VACUUM INTO '$BASE.db';"
sqlite3 "$BASE.db" "PRAGMA integrity_check;"
sqlite3 "$BASE.db" "SELECT COUNT(*) FROM Sale;"   # lihat rowCounts di manifest

# 2. Kompresi + enkripsi SEBELUM publikasi
gzip -c "$BASE.db" > "$BASE.db.gz"
age -r "$RECIPIENT" -o "$BASE.db.gz.age" "$BASE.db.gz"

# 3. Hapus plaintext/.gz di finally (implementasi: trap EXIT), baru checksum ciphertext
rm -f "$BASE.db" "$BASE.db.gz"
sha256sum "$BASE.db.gz.age" > "$BASE.db.gz.age.sha256"

# 4. Rename atomik ciphertext + sidecar, lalu verifikasi sidecar
mv "$BASE.db.gz.age" "$DST"
mv "$BASE.db.gz.age.sha256" "$DST.sha256"
sha256sum -c "$DST.sha256"
fsync "$DST"    # implementasi script: fsync file & dir
```

> `rm -f` di atas adalah ilustrasi `finally`; implementasi wajib memakai `trap EXIT` agar plaintext ikut terhapus saat job gagal di tengah. Alternatif setara untuk snapshot: `sqlite3 source.db ".backup '/path/.tmp/tmp.db'"` — tetap melalui gzip + `age` sebelum publish.

### Guard snapshot minimum

Snapshot **gagal** (tidak dipublish, tidak di-prune, status tidak ditandai sukses) bila salah satu kondisi terpenuhi:

| Kondisi | Keputusan | Alasan |
|---|---|---|
| Ukuran ciphertext < **2048 byte** | Failure | Terlalu kecil untuk DB dengan schema aplikasi; indikasi snapshot kosong/terpotong. |
| `rowCounts.Product`, `rowCounts.Sale`, **dan** `rowCounts.Customer` **semuanya 0** | Failure | Tidak ada data bisnis minimum; kemungkinan snapshot salah target atau gagal sebelum commit. |

- Guard ini berlaku sebelum publish lokal dan sebelum upload offsite.
- Satu tabel kosong masih boleh asalkan tidak ketiganya kosong; tetap catat `rowCounts` di manifest dan jelaskan anomali di log.
- `integrityCheck` harus `ok`; guard ini **melengkapi**, bukan menggantikan, `PRAGMA integrity_check`.

### Kenapa aman

| Risiko | `cp` mentah DB WAL | `VACUUM INTO` / `.backup` |
|---|---|---|
| Konsistensi transaksi | Bisa menangkap state parsial saat write aktif | Menghasilkan snapshot konsisten dari backup API |
| WAL/SHM | Perlu menangani `-wal` dan `-shm` secara tepat | Output adalah file DB snapshot bersih |
| Integritas | Bisa corrupt/inconsistent | Bisa langsung diverifikasi dengan `PRAGMA integrity_check` |
| Pemulihan | Berisiko butuh recovery manual | Lebih mudah dipromosikan sebagai DB restore |
| Paparan plaintext | `.db` bisa tersimpan di direktori backup | Plaintext hanya di `.tmp`; yang dipublikasikan `.db.gz.age`; `.db`/`.gz` dihapus di `finally` |
| Artefak kecil/kosong | Terdeteksi terlambat saat restore | Ditolak oleh guard ukuran < 2048 byte dan rowCounts nol |

### Penanganan WAL / `-shm`

- Produksi SQLite sebaiknya memakai mode WAL untuk konkurensi baca/tulis.
- Snapshot **tidak** menyalin `pos.db-wal` dan `pos.db-shm` sebagai artefak backup.
- `VACUUM INTO`/`.backup` membaca state konsisten dan menulis DB hasil snapshot terpisah.
- Setelah snapshot dibuat, jalankan `PRAGMA integrity_check;` pada file hasil sebelum dianggap sukses.
- Jangan hapus WAL produksi secara manual; biarkan SQLite mengelola checkpoint.

### Publikasi atomik

1. Tulis snapshot plaintext ke `.tmp` di filesystem yang sama (same filesystem).
2. Jalankan `PRAGMA integrity_check;` + row count pada file `.tmp`, lalu terapkan guard snapshot minimum.
3. `gzip`, lalu enkripsi dengan `age` menjadi `.db.gz.age` **masih di `.tmp`**.
4. Hapus `.db` dan `.gz` di `finally` (trap EXIT, sukses maupun gagal); hanya ciphertext yang tersisa.
5. `fsync` file ciphertext, tulis sidecar `.sha256` dengan format `<hash>  <basename>` dan manifest sementara.
6. `rename` atomik `.db.gz.age` (dan sidecar `.sha256`) ke nama final, lalu `fsync` direktori tujuan. Verifikasi sidecar terhadap file final.
7. Update symlink `latest.db.gz.age` dan `previous.db.gz.age` (keduanya menunjuk ke ciphertext) serta `backup-status.json` secara atomik. Tidak ada jalur yang mempublikasikan `.db`/`.gz`.

### Cleanup `.tmp` dan sweeper artefak stale

- `trap EXIT` menghapus `.db` dan `.gz` di `.tmp` **pada sukses maupun gagal**; jangan mengandalkan `rm` di akhir blok sukses saja.
- Job cleanup/sweeper menghapus artefak `.tmp` yang **stale > 24 jam** (mis. sisa proses yang mati mendadak).
- Sweeper hanya menyentuh `.tmp`; ia tidak boleh menghapus snapshot final, manifest, sidecar, atau symlink.
- Artefak stale tercatat di `backup.log` agar kegagalan tidak diam-diam hilang.

## 4. Struktur Direktori & Permission

### Rekomendasi layout

```text
/home/ferrymorrisey/pos-grosir/prisma/
  dev.db                      # DB yang dibackup (bukan di public/, bukan di web root)

/home/ferrymorrisey/pos-backups/
  .tmp/                       # plaintext sementara (VACUUM INTO + gzip), dihapus via trap EXIT; sweeper stale >24 jam
  hourly/                     # hanya ciphertext .db.gz.age + manifest/checksum
  daily/                      # hanya ciphertext .db.gz.age + manifest/checksum
  weekly/                     # hanya ciphertext .db.gz.age + manifest/checksum
  monthly/                    # hanya ciphertext .db.gz.age + manifest/checksum
  previous/                   # ciphertext pre-restore: pre-restore-YYYYMMDD-HHMMSS.db.gz.age
  manifests/
  logs/
    backup.log
  latest.db.gz.age -> hourly/pos-YYYYMMDD-HHMMSS.db.gz.age   # target ciphertext
  previous.db.gz.age -> hourly/...                            # target ciphertext
  backup-status.json
```

### Aturan permission

- Owner: user service khusus, mis. `pos:pos`; proses backup dijalankan oleh user yang sama atau user backup dengan akses read terkontrol.
- Direktori: `0700`.
- File DB/manifes/log/status: `0600`.
- Kunci enkripsi tidak disimpan di direktori ini; lihat [BACKUP-KEY-RUNBOOK.md](./BACKUP-KEY-RUNBOOK.md).
- Direktori final (`hourly/`, `daily/`, `weekly/`, `monthly/`, `previous/`, `latest.db.gz.age`, `previous.db.gz.age`) tidak boleh berisi `.db`/`.gz` plaintext. Symlink sendiri juga tidak boleh menunjuk ke plaintext.
- **Tidak boleh** di dalam `public/`, web root, direktori repo yang bisa di-serve, atau bucket publik.
- Flashdisk/NAS/cloud hanya menerima ciphertext `.db.gz.age`; tidak ada salinan `.db`/`.gz` plaintext.

### Konfigurasi produksi yang direkomendasikan

```env
# Contoh produksi
DATABASE_URL="file:/home/ferrymorrisey/pos-grosir/prisma/dev.db"
# SESSION_SECRET dan secret lain tetap di secret store/env runtime, bukan di backup plaintext
# Identitas age: HANYA di env proses/password manager, bukan di repo atau .env
```

Catatan: path bisa berbeda sesuai deployment, tetapi harus eksplisit, di luar web root, dan punya prosedur permission/backup yang sama.

## 5. Naming & Manifest

### Konvensi nama

- Artefak final (lokal **dan** offsite): `pos-YYYYMMDD-HHMMSS.db.gz.age`
- Sidecar final: `pos-YYYYMMDD-HHMMSS.db.gz.age.sha256` dengan baris `<hash>  <basename>`
- Manifest: `pos-YYYYMMDD-HHMMSS.manifest.json`
- Rollback promosi: `pre-restore-YYYYMMDD-HHMMSS.db.gz.age` di direktori `previous/` (ciphertext)
- Nama sementara di `.tmp` (sudah dihapus sebelum publish): `pos-YYYYMMDD-HHMMSS.db` dan `pos-YYYYMMDD-HHMMSS.db.gz`

Contoh: `pos-20261130-080000.db.gz.age`

### Isi manifest

Manifest ditulis per snapshot dan ikut disalin/dirujuk saat verifikasi. Contoh di bawah ilustratif; field final mengikuti implementasi backend.

```json
{
  "createdAt": "2026-11-30T08:00:00+07:00",
  "timezone": "Asia/Jakarta",
  "hostname": "pos-toko-01",
  "appVersion": "0.1.0",
  "gitCommit": null,
  "dbPath": "/home/ferrymorrisey/pos-grosir/prisma/dev.db",
  "snapshotFile": "pos-20261130-080000.db.gz.age",
  "localSnapshotFile": "pos-20261130-080000.db",
  "compressedFile": "pos-20261130-080000.db.gz",
  "temporaryArtifactsRemoved": true,
  "plaintextSha256": "<sha256-db-plaintext>",
  "ciphertextSha256": "<sha256-ciphertext-final>",
  "sizeBytesPlaintext": 1234567,
  "sizeBytesCiphertext": 456789,
  "encryption": "age",
  "prismaSchemaHash": "<sha256-prisma/schema.prisma>",
  "migrationList": [
    "20261129000000_p0_sync_batch_login_throttle"
  ],
  "rowCounts": {
    "Sale": 1200,
    "Product": 350,
    "Customer": 220,
    "AuditLog": 5400
  },
  "integrityCheck": "ok",
  "backupType": "hourly",
  "retentionClass": "hourly",
  "offsite": {
    "provider": "r2",
    "uploaded": true,
    "objectKey": "pos/hourly/2026/11/30/pos-20261130-080000.db.gz.age"
  }
}
```

`snapshotFile` wajib menunjuk ciphertext final; `ciphertextSha256` wajib ada dan diverifikasi sebelum dekripsi. `localSnapshotFile`/`compressedFile` hanya catatan nama artefak sementara di `.tmp` dan **sudah dihapus** (`temporaryArtifactsRemoved: true`) sebelum file dipublikasikan; keduanya **bukan** file yang boleh dibaca dari direktori backup. `plaintextSha256` dihitung di `.tmp` sebelum penghapusan dan dipakai untuk verifikasi hasil dekripsi di direktori restore temporer.

Sidecar `.sha256` dibuat untuk artefak ciphertext dan diverifikasi dengan `sha256sum -c <file>.sha256` sebelum dekripsi, promosi, maupun restore. Hash di sidecar harus sama dengan `ciphertextSha256` di manifest.

Catatan: `rowCounts` adalah verifikasi cepat, bukan pengganti `integrity_check`. Minimal wajib mencakup `Sale`, `Product`, `Customer`, `AuditLog` (lihat guard di §3). Untuk tabel besar, batasi query count agar tidak membebani jam sibuk.

## 6. Enkripsi Offsite

### Keputusan final

- **Lokal + offsite terenkripsi**.
- Semua snapshot yang dipublikasikan, lokal maupun offsite, adalah ciphertext `age` (`.db.gz.age`). **Tidak ada jalur restore berbasis plaintext**, juga tidak ada plaintext di cloud maupun flashdisk.
- `.db` dan `.gz` hanya ada sementara di `.tmp` saat `VACUUM INTO` + integrity check + row count + gzip + enkripsi, lalu dihapus di `finally`.
- `--local-only` berarti **tidak upload offsite**, bukan berarti snapshot dipublish sebagai plaintext; jalur ini tetap memakai `age`.
- `verify`/`restore` selalu memakai `age -d -i "$BACKUP_AGE_IDENTITY_FILE"` dengan path file identity 0600 yang ditulis sementara dari password manager (lihat [BACKUP-KEY-RUNBOOK.md](./BACKUP-KEY-RUNBOOK.md)); tidak ada jalur baca plaintext langsung dari direktori backup.
- Symlink `latest.db.gz.age` dan `previous.db.gz.age` serta target keduanya ciphertext; rollback promosi memakai `previous/pre-restore-*.db.gz.age` (ciphertext), bukan `.db` plaintext.

### Rekomendasi enkripsi

| Opsi | Kelebihan | Kekurangan | Rekomendasi |
|---|---|---|---|
| **age** | Sederhana, modern, cocok otomasi | Manajemen recipient/key perlu disiplin | **Utama** untuk tim kecil |
| GPG symmetric | Umum, tersedia luas | UX/opsi lebih kompleks, rawan konfigurasi lemah | Alternatif bila tim sudah familiar |
| Restic/Borg + repo terenkripsi | Dedup, snapshotting matang | Lebih kompleks, overhead belajar/operasi | Opsi jika skala/data tumbuh |

Contoh `age`:

```bash
# Enkripsi artefak di .tmp sebelum publish/upload
age -r age1...recipient... -o /home/ferrymorrisey/pos-backups/.tmp/pos-20261130-080000.db.gz.age \
  /home/ferrymorrisey/pos-backups/.tmp/pos-20261130-080000.db.gz

# Hapus plaintext/.gz (finally), baru publish ciphertext secara atomik
rm -f /home/ferrymorrisey/pos-backups/.tmp/pos-20261130-080000.db \
      /home/ferrymorrisey/pos-backups/.tmp/pos-20261130-080000.db.gz
mv /home/ferrymorrisey/pos-backups/.tmp/pos-20261130-080000.db.gz.age \
   /home/ferrymorrisey/pos-backups/hourly/pos-20261130-080000.db.gz.age

# Dekripsi saat verify/restore: identity file 0600 sementara dari password manager, path di env proses
umask 077
export BACKUP_AGE_IDENTITY_FILE=/secure/path/age.key
<perintah-pengambilan-dari-password-manager> > "$BACKUP_AGE_IDENTITY_FILE"
chmod 600 "$BACKUP_AGE_IDENTITY_FILE"
trap 'rm -f "$BACKUP_AGE_IDENTITY_FILE"' EXIT
age -d -i "$BACKUP_AGE_IDENTITY_FILE" -o /restore/tmp/pos.db.gz /restore/tmp/pos.db.gz.age
```

### Verifikasi offsite (readback)

Upload saja tidak cukup: ciphertext di cloud dibaca kembali dan dibandingkan hashnya.

| Langkah | Perintah contoh | Tujuan |
|---|---|---|
| Cek objek remote | `rclone check <LOCAL_DIR> <REMOTE>:<PATH>` | Memastikan objek yang diupload ada dan cocok dengan ciphertext lokal. |
| Readback hash | `rclone cat <REMOTE>:<PATH>/pos-20261130-080000.db.gz.age \| sha256sum` | Menghitung hash ciphertext dari cloud tanpa menulis file plaintext. |
| Bandingkan | hasil readback vs sidecar `.sha256` dan `ciphertextSha256` di manifest | Mendeteksi truncasi, korupsi, atau objek yang salah. |

- Config rclone host ini: `/home/ferrymorrisey/.config/rclone/rclone.conf` (mode 600, di luar repo). Default bawaan kode berbeda — lihat `scripts/lib/backup-config.ts`; selalu set `BACKUP_RCLONE_CONFIG` secara eksplisit di cron/env.
- Override: `BACKUP_RCLONE_CONFIG` (mis. `BACKUP_RCLONE_CONFIG=/home/ferrymorrisey/.config/rclone/rclone-staging.conf`).
- Remote dikonfigurasi di file config tersebut, bukan di repo atau `.env`.
- Kegagalan readback atau ketidaksesuaian hash = insiden; jangan menandai offsite sebagai sukses hanya karena `uploaded: true`.

### Manajemen kunci/secret

- Identity `age` hanya berasal dari **env proses** atau **password manager**, tidak pernah dari repo atau `.env`.
- Passphrase/private key disimpan di password manager Owner (plus satu cadangan sesuai runbook).
- **Tidak** disimpan di repo, `.env`, image container, bucket offsite, atau direktori backup.
- Prosedur lengkap (emergency decrypt, rotasi, uji akses bulanan) ada di [BACKUP-KEY-RUNBOOK.md](./BACKUP-KEY-RUNBOOK.md).

### Target offsite murah

| Target | Biaya | Kelebihan | Trade-off |
|---|---|---|---|
| Cloudflare R2 / Backblaze B2 | Rendah/free-tier kecil | Offsite nyata, mudah otomasi | Butuh internet, akun, API key management |
| NAS kantor/rumah owner | Modal awal | Cepat restore lokal jaringan | Bukan offsite geografis murni jika satu lokasi |
| Flashdisk terenkripsi dibawa Owner | Murah | Sederhana, tidak tergantung cloud | Manual, risiko hilang/lupa, tidak real-time |

Rekomendasi praktis budget < Rp 5 juta: **disk lokal/NAS kecil + 1 cloud object storage murah** atau **disk lokal + flashdisk terenkripsi** jika cloud belum memungkinkan. Tetap patuhi 3-2-1 secara logis, dengan ciphertext saja di semua salinan.

## 7. Schedule & Retention

### Keputusan final

- **Lokal + offsite terenkripsi**.
- **Retensi lengkap**: 24 hourly + 14 daily + 8 weekly + 12 monthly.
- **Jadwal AKTIF (5 Des 2026)** dipasang via **crontab user** (bukan `/etc/cron.d` — host tanpa sudo), memakai wrapper di luar repo. Jam operasional 08:00–20:00 WIB berjalan; jadwal di luar jam operasional menunggu keputusan Owner.
- `npm run backup:healthcheck` dijadwalkan harian (exit 0/1) tetapi **belum ada notifikasi eksternal** — kegagalan tetap harus dicek manual.

### Crontab yang SEDANG AKTIF (crontab user)

```cron
# Dipasang via `crontab` user (BUKAN /etc/cron.d — host tanpa sudo).
# Wrapper: /home/ferrymorrisey/.local/bin/pos-backup-run.sh dan pos-backup-healthcheck.sh (di luar repo).
0 8-20 * * * /home/ferrymorrisey/.local/bin/pos-backup-run.sh hourly
30 20 * * * /home/ferrymorrisey/.local/bin/pos-backup-healthcheck.sh
```

Catatan:

- `CRON_TZ=Asia/Jakarta` tercatat di template, tetapi **Ubuntu cron 3.0pl1 tidak memakai CRON_TZ untuk parsing**; jam sistem sudah Asia/Jakarta sehingga jadwal lokal sudah benar — **jangan konversi jam ke UTC**.
- Hourly = 13 run/hari (08:00–20:00 WIB) → RPO maks 1 jam pada jam operasional; jeda 20:00–08:00 bisa ~12 jam karena **crontab malam belum dipasang (menunggu keputusan Owner)**.
- `daily`/`weekly`/`monthly` **belum** ada di crontab aktif.

### Template cron (BELUM diaktifkan — menunggu Owner review)

```cron
# TEMPLATE ONLY — file di deploy/pos-backup.cron; jangan install ke crontab sebelum Owner review.
CRON_TZ=Asia/Jakarta
# Hourly saat jam operasi (08:00–20:00 WIB)
0 8-20 * * * cd <PATH_REPO> && npm run backup:hourly

# Daily setelah tutup
59 23 * * * cd <PATH_REPO> && npm run backup:daily

# Weekly Minggu dini hari
0 2 * * 0 cd <PATH_REPO> && npm run backup:weekly

# Monthly tanggal 1 dini hari
0 2 1 * * cd <PATH_REPO> && npm run backup:monthly

# Health check (setelah Owner review dan cron backup aktif)
0 8 * * * cd <PATH_REPO> && npm run backup:healthcheck
```

> Template di atas bukan bukti job berjalan — mekanisme yang aktif adalah crontab user + wrapper di atas, bukan file template. Owner review diperlukan sebelum baris daily/weekly/monthly/jadwal malam dipasang. Jangan membuat automation/OpenCode scheduler sebagai pengganti job sistem.

### Kebijakan retensi

| Kelas | Simpan | Catatan |
|---|---:|---|
| Hourly | 24 snapshot | Menutup kebutuhan RPO ≤ 1 jam pada hari operasi (terbukti oleh drill 5 Des 2026 pada jam operasional). |
| Daily | 14 snapshot | Pemulihan hari sebelumnya/minggu terakhir. |
| Weekly | 8 snapshot | Titik pulih bulanan menengah. |
| Monthly | 12 snapshot | Arsip tahunan ringan. |

### Aturan pruning

- Pruning hanya setelah snapshot baru **sukses**, manifest valid, integrity ok, sidecar terverifikasi, guard §3 lolos, dan upload + readback offsite sukses (jika kebijakan kelas tersebut mengharuskan offsite).
- **Prune hanya bila `lastSuccessAt` berusia < 25 jam.** Bila `lastSuccessAt` sudah ≥ 25 jam, **jangan prune** — perlakukan sebagai insiden dan pertahankan semua snapshot yang ada.
- Ambang 25 jam dapat di-override dengan `BACKUP_MAX_STATUS_AGE_HOURS` (jam). Nilai yang lebih ketat boleh dipakai; jangan menaikkan tanpa keputusan Owner.
- **Jangan pernah menghapus backup sukses terbaru** walau melewati retensi kelas tertentu.
- Simpan `backup-status.json` atomik:

```json
{
  "lastSuccessAt": "2026-11-30T20:00:00+07:00",
  "lastSuccessFile": "pos-20261130-200000.db.gz.age",
  "lastSuccessType": "hourly",
  "lastIntegrity": "ok",
  "lastOffsiteUpload": "ok",
  "lastFailureAt": null,
  "lastFailureReason": null
}
```

### Health check: `npm run backup:healthcheck`

Script ini mengembalikan **exit 0** (sehat) atau **exit 1** (gagal). Pemeriksaan yang wajib:

| Cek | Kriteria |
|---|---|
| Kesegaran | `lastSuccessAt` < 25 jam, atau sesuai `BACKUP_MAX_STATUS_AGE_HOURS`. |
| Integritas | Manifest terakhir `integrityCheck == ok`; ukuran ciphertext > 0 dan lolos guard §3. |
| Offsite | Upload sukses **dan** readback `rclone cat`/`rclone check` cocok dengan hash. |
| Symlink | `latest.db.gz.age` dan `previous.db.gz.age` ada dan targetnya ciphertext `.db.gz.age`, bukan plaintext. |
| Sidecar | `.sha256` ada, berformat `<hash>  <basename>`, dan `sha256sum -c` lolos. |
| Absence plaintext | Tidak ada `.db`/`.gz` di direktori backup final, cloud, flashdisk, atau target symlink. |

Jika gagal:

- Tulis ke `backup.log` dan `backup-status.json`; **belum ada notifikasi eksternal** (webhook/email/Telegram belum dihubungkan).
- Tandai sebagai insiden operasional; jangan diam-diam dianggap sehat.
- Jalankan manual sampai Owner menyetujui penjadwalan cron; lihat template di atas.

## 8. Restore Drill

### Tujuan drill

Membuktikan backup bisa dipulihkan dalam RTO ≤ 30 menit dan data penting dapat diverifikasi. Status saat ini: **LULUS — drill terukur 5 Des 2026** (backup 1,11 s; restore 1,06 s; gabungan ~2,17 s ≤ 1800 s; laporan `/home/ferrymorrisey/pos-backups/drill-report.txt`). Wajib diulang berkala.

### Prosedur restore ke DB temporer

1. **Pilih snapshot ciphertext**: gunakan `latest.db.gz.age` (symlink ke ciphertext) atau artefak `.db.gz.age` titik waktu yang diminta.
2. **Ambil artefak**: salin ciphertext dari offsite/lokal ke `/home/ferrymorrisey/pos-backups/restore-tmp/` (direktori restore temporer, bukan direktori backup final).
3. **Verifikasi checksum ciphertext** terhadap sidecar `.sha256` (`<hash>  <basename>`) dan `ciphertextSha256` di manifest.
4. **Dekripsi** dengan `age -d -i "$BACKUP_AGE_IDENTITY_FILE"` (path file identity 0600 sementara dari password manager, sesuai runbook) ke file `.gz` temporer.
5. **Verifikasi plaintext hasil dekripsi**: `gzip -t`, SHA-256 terhadap `plaintextSha256` di manifest.
6. **Integritas + row count**: `PRAGMA integrity_check;` (via `sqlite3` CLI; alternatif `node:sqlite` bila sesuai runtime) lalu hitung baris tabel kunci. Gunakan DB hasil dekripsi hanya sebagai DB temporer, bukan DB produksi.

```bash
# Urutan wajib: checksum ciphertext → age decrypt → sha256 plaintext → gzip -t/integrity → row count → smoke
set -euo pipefail
cd /home/ferrymorrisey/pos-backups/restore-tmp
ARCHIVE="pos-20261130-080000.db.gz.age"
GZ="${ARCHIVE%.age}"
DB="restore.db"

sha256sum -c "$ARCHIVE.sha256"   # sidecar: "<hash>  <basename>"

# identity: file 0600 sementara dari password manager Owner; env hanya berisi path-nya
export BACKUP_AGE_IDENTITY_FILE=/secure/path/age.key
<perintah-pengambilan-dari-password-manager> > "$BACKUP_AGE_IDENTITY_FILE"
chmod 600 "$BACKUP_AGE_IDENTITY_FILE"
trap 'rm -f "$BACKUP_AGE_IDENTITY_FILE"' EXIT
age -d -i "$BACKUP_AGE_IDENTITY_FILE" -o "$GZ" "$ARCHIVE"
gzip -t "$GZ"
gunzip -c "$GZ" > "$DB"
echo "<sha256-db-plaintext>  $DB" | sha256sum -c -

sqlite3 "$DB" "PRAGMA integrity_check;"
sqlite3 "$DB" "SELECT COUNT(*) FROM Sale;"
sqlite3 "$DB" "SELECT COUNT(*) FROM Product;"
sqlite3 "$DB" "SELECT COUNT(*) FROM Customer;"
sqlite3 "$DB" "SELECT COUNT(*) FROM AuditLog;"
```

> **Peringatan:** dilarang membaca `pos.db` langsung dari `hourly/`, `daily/`, `weekly/`, `monthly/`, `previous/`, `latest.db.gz.age`, `previous.db.gz.age`, atau offsite. Direktori backup final tidak menyimpan plaintext; satu-satunya jalur baca adalah `age -d -i "$BACKUP_AGE_IDENTITY_FILE"` ke direktori temporer.

7. **Bandingkan row count** dari langkah 6 dengan manifest. Selisih kecil dapat terjadi jika snapshot berbeda titik waktu; harus dijelaskan oleh `createdAt`.
8. **Cek kompatibilitas schema**. Jika perlu validasi Prisma di DB temporer, jalankan hanya di DB temporer:

```bash
DATABASE_URL="file:/home/ferrymorrisey/pos-backups/restore-tmp/restore.db" npx prisma db push --skip-generate
```

> Catatan: ini hanya smoke/check kompatibilitas di DB temporer. Produksi normal seharusnya memakai jalur migrasi yang sudah di-baseline.

9. **Smoke baca API/UI**: login Owner, buka daftar produk, riwayat sale, detail piutang, audit log. Pastikan field sensitif tetap terlindungi oleh RBAC.

### Prosedur promosi ke produksi

1. Umumkan maintenance singkat.
2. Stop service aplikasi POS.
3. Backup dulu DB produksi saat ini sebagai ciphertext `previous/pre-restore-YYYYMMDD-HHMMSS.db.gz.age`: plaintext hanya di `.tmp`, dienkripsi dengan `age`, sidecar `.sha256` dibuat, lalu plaintext dihapus. Jangan menaruh `.db`/`.gz` di direktori backup final, cloud, flashdisk, atau target symlink.
4. Letakkan DB hasil restore (dari dekripsi ciphertext) di lokasi temporer yang sama filesystem.
5. `fsync` file.
6. Swap atomik (`mv`) ke path produksi, mis. `/home/ferrymorrisey/pos-grosir/prisma/dev.db`.
7. Pastikan permission `0600` dan owner benar.
8. Start service.
9. Verifikasi: login, transaksi baca, laporan, audit, health endpoint/aplikasi.

**Flag wajib untuk promosi:** `--promote` hanya diterima bila disertakan **--yes dan --service-stopped** (keduanya). Tanpa keduanya, promosi ditolak. Flag ini ada untuk mencegah promosi tidak sengaja pada service yang masih berjalan.

```bash
# Ilustrasi — jangan jalankan tanpa prosedur maintenance dan Owner review
npm run backup:restore -- --promote --yes --service-stopped
```

### Rollback

- Jika verifikasi pasca-promosi gagal, stop service.
- **Rollback promosi = `previous/pre-restore-*.db.gz.age` (ciphertext), bukan `.db` plaintext.** Dekripsi dengan `age -d -i "$BACKUP_AGE_IDENTITY_FILE"` ke lokasi temporer terlebih dahulu, verifikasi sidecar/manifest, lalu swap kembali dari situ. `previous.db.gz.age` juga merupakan symlink ke ciphertext, bukan ke plaintext.
- Start service.
- Catat insiden, penyebab, dan snapshot yang gagal dipromosikan.

### Frekuensi drill

- **Bulanan**: restore ke DB temporer + integrity + row count + smoke baca.
- **Setelah perubahan schema besar/migrasi**: drill tambahan sebelum dianggap aman.
- **Setelah perubahan infrastruktur backup**: drill parsial (decrypt + integrity).
- Catat durasi drill sebagai bukti RPO/RTO; drill terakhir 5 Des 2026 LULUS (lihat §8). Ulangi berkala — angka lama bukan jaminan untuk data yang tumbuh.

### Target RTO drill

- Waktu ukur dari "mulai restore" sampai "aplikasi bisa dipakai dan smoke check lulus".
- Target: **≤ 30 menit**. Terbukti pada drill 5 Des 2026 (gabungan ~2,17 s). Jika lebih, catat bottleneck (download offsite, decrypt, verifikasi, restart service).

## 9. Monitoring & Tanggung Jawab

### RACI sederhana

| Aktivitas | Owner | Admin/Kasir | Catatan |
|---|---|---|---|
| Memastikan backup job aktif | Owner / operator teknis | - | Cron jam operasional **aktif via crontab user**; crontab di luar jam operasional masih menunggu Owner review. |
| Menjalankan/meninjau `npm run backup:healthcheck` | Owner | - | Exit 0/1; **belum ada notifikasi eksternal**, jadi harus dicek manual. |
| Menyimpan kunci di password manager | Owner | - | Lihat [BACKUP-KEY-RUNBOOK.md](./BACKUP-KEY-RUNBOOK.md); tidak dibagikan lewat chat biasa. |
| Menjalankan restore drill | Owner / teknis | - | Admin/Kasir hanya uji fungsional jika diminta. |
| Respons insiden backup gagal | Owner / teknis | - | Eskalasi same day. |

### Yang dicatat

- Waktu backup mulai/selesai.
- Jenis backup: hourly/daily/weekly/monthly.
- File, ukuran, checksum ciphertext (sidecar), integrity result, hasil readback offsite.
- Status upload offsite.
- Error stack/message ringkas; cleanup `.tmp` dan sweeper artefak stale.
- Hasil restore drill: durasi, snapshot, pass/fail, catatan.

### Eskalasi

- **Gagal 1 kali hourly**: investigasi sebelum jam operasi berikutnya; pastikan daily tetap ada.
- **Tidak ada backup sukses > 25 jam** (`lastSuccessAt` ≥ 25 jam, atau sesuai override): insiden prioritas tinggi; jangan prune; cek sebelum transaksi berjalan ramai.
- **Integrity gagal / decrypt gagal / sidecar tidak cocok**: blokir snapshot sebagai "bad", jangan hapus snapshot lama yang sehat, eskalasi segera.
- **Offsite gagal atau readback hash beda tapi lokal sukses**: tetap insiden medium; perbaiki dalam 24 jam karena 3-2-1 terganggu.
- **Ditemukan `.db`/`.gz` plaintext di lokasi final/cloud/flashdisk/symlink**: insiden keamanan; hapus setelah diamankan dan telusuri jalur yang menulisnya.

## 10. Offline PWA Caveat + Mitigasi

### Caveat penting

Antrean offline PWA berada di **IndexedDB perangkat/browser kasir**, bukan di server. Snapshot DB server **tidak** menyelamatkan transaksi yang masih:

- `pending` — belum dikirim.
- `sending` — sedang dikirim.
- `failed` — gagal sinkron dan butuh tindakan.

### Dampak operasional

- Jika perangkat kasir rusak/hilang sebelum sync, transaksi offline yang belum tersinkron dapat hilang.
- Backup server hanya menjamin data yang sudah diterima dan dikomit server.

### Mitigasi wajib

- **Kasir wajib sync sebelum shutdown/close shift**: cek indikator antrian kosong.
- Tampilkan status outbox yang jelas: `pending/sending/failed`, jumlah item, waktu terakhir sync.
- Jangan izinkan tutup shift tanpa konfirmasi jika masih ada antrian gagal/pending.
- Saat koneksi kembali, jalankan flush otomatis dengan backoff dan idempotency key.
- Owner/Admin memantau anomali: transaksi kasir tidak muncul, jumlah outbox gagal, atau device lama tidak sync.
- SOP kehilangan perangkat: catat transaksi manual sementara dari bukti fisik, lalu input ulang dengan audit note; jangan menganggap backup server bisa memulihkannya.

## 11. Roadmap Implementasi

Perilaku di dokumen ini terimplementasi. Status operasional per **5 Des 2026**: cron jam operasional **aktif via crontab user**, kunci **sudah dites**, offsite **aktif dengan readback identik**, dan drill RPO/RTO **LULUS terukur**. Yang belum: notifikasi eksternal (ditunda Owner), crontab di luar jam operasional (menunggu Owner), serta `APP_ORIGIN`/`ALLOWED_ORIGINS` masih kosong. Jangan menganggap seluruh kontrak berjalan di produksi sebelum sisa itu diselesaikan.

### Script yang terimplementasi

| Script | Tujuan | Catatan keamanan |
|---|---|---|
| `scripts/backup.ts` | Snapshot konsisten, checksum, manifest, enkripsi, upload offsite | Pakai `VACUUM INTO`/`.backup` di `.tmp`; gzip + `age` sebelum publish; `trap EXIT` hapus plaintext; guard ukuran/rowCounts; sidecar `.sha256`; sweep stale >24 jam; readback offsite. |
| `scripts/verify-backup.ts` | Integrity check, decrypt test opsional, cek manifest/checksum | Verifikasi sidecar `<hash>  <basename>` dan `ciphertextSha256`. |
| `scripts/restore.ts` | Restore ke DB temporer dan/atau promosi terkontrol | Promosi wajib `--promote --yes --service-stopped`; rollback dari `previous/pre-restore-*.db.gz.age` (ciphertext). |
| `scripts/prune.ts` | Retensi 24/14/8/12 dengan aturan "jangan hapus sukses terbaru" | Hanya bila `lastSuccessAt` < 25 jam (override `BACKUP_MAX_STATUS_AGE_HOURS`). |
| `scripts/healthcheck.ts` | `npm run backup:healthcheck`, exit 0/1 | Cek kesegaran, integritas, offsite, symlink, sidecar, absence plaintext; belum ada notifikasi eksternal. |

### Package scripts — terimplementasi; cron & drill aktif (5 Des 2026), sisa: notifikasi & allowlist origin

```json
{
  "scripts": {
    "backup:hourly": "tsx scripts/backup.ts --type hourly",
    "backup:daily": "tsx scripts/backup.ts --type daily",
    "backup:weekly": "tsx scripts/backup.ts --type weekly",
    "backup:monthly": "tsx scripts/backup.ts --type monthly",
    "backup:verify": "tsx scripts/verify-backup.ts",
    "backup:restore": "tsx scripts/restore.ts",
    "backup:prune": "tsx scripts/prune.ts",
    "backup:healthcheck": "tsx scripts/healthcheck.ts"
  }
}
```

Script `npm run backup:check` (`--dry-run --local-only`) tetap merupakan dry-run; `--local-only` tidak mengubah kewajiban enkripsi `age`.

### Variabel konfigurasi yang relevan

| Variabel | Default | Fungsi |
|---|---|---|
| `RCLONE_CONFIG` | default bawaan kode (lihat `scripts/lib/backup-config.ts`) | Config remote `rclone` untuk offsite. Host ini memakai `/home/ferrymorrisey/.config/rclone/rclone.conf` via `BACKUP_RCLONE_CONFIG`. |
| `BACKUP_RCLONE_CONFIG` | — | Override path config `rclone` (mis. environment staging). **Selalu diset eksplisit di cron/env host ini.** |
| `BACKUP_MAX_STATUS_AGE_HOURS` | `25` | Usia maksimal `lastSuccessAt` sebelum healthcheck gagal dan prune dilarang. |
| `BACKUP_AGE_IDENTITY_FILE` | — | Path file identity `age` berizin `0600` yang ditulis sementara dari password manager (bukan literal key); dipakai `verify`/`restore`, atau gunakan flag `--identity`. Lihat [BACKUP-KEY-RUNBOOK.md](./BACKUP-KEY-RUNBOOK.md). |

### Dependensi/alat yang mungkin dibutuhkan

- `sqlite3` CLI tersedia di host produksi.
- `age` atau GPG untuk enkripsi.
- Tool upload offsite sesuai target (mis. `rclone`, AWS CLI kompatibel R2/B2) — pilih satu, jangan menambah dependency aplikasi Node yang tidak perlu.
- Cron di host Linux — **AKTIF via crontab user** (bukan `/etc/cron.d`, host tanpa sudo): `0 8-20 * * * /home/ferrymorrisey/.local/bin/pos-backup-run.sh hourly` dan `30 20 * * * /home/ferrymorrisey/.local/bin/pos-backup-healthcheck.sh`. Template `deploy/pos-backup.cron` **bukan** mekanisme yang berjalan.

### Guardrails implementasi

- Jangan pernah backup `.env` plaintext.
- Jangan pernah menyimpan passphrase/kunci di repo, `.env`, atau direktori backup.
- **Jangan pernah menyimpan plaintext `.db`/`.gz` di direktori backup final, cloud, flashdisk, atau target symlink.**
- **Jangan menganggap `LOCAL_ONLY`/`--local-only` sebagai izin plaintext**: opsi itu hanya mematikan upload offsite; `age` tetap wajib.
- Sidecar `.sha256` wajib dibuat dan diverifikasi; jangan menerima snapshot tanpa checksum yang cocok.
- Offsite wajib di-readback (`rclone cat`/`rclone check`) dan hashnya dibandingkan.
- Guard snapshot minimum wajib: < 2048 byte atau `Product`/`Sale`/`Customer` semua 0 → failure.
- Promosi wajib `--promote --yes --service-stopped`; rollback memakai `previous/pre-restore-*.db.gz.age` (ciphertext), bukan `.db` plaintext.
- Cleanup `.tmp` pada sukses dan gagal; sweeper artefak stale > 24 jam.
- Prune hanya bila `lastSuccessAt` < 25 jam (override `BACKUP_MAX_STATUS_AGE_HOURS`).
- Jangan pernah menulis backup ke `public/`.
- Jangan pernah menghapus backup terakhir yang sukses.
- Semua command backup/restore harus menulis audit log operasional.

## Lampiran A — Checklist Operasional Singkat

> Jalankan manual sampai Owner menyetujui pengaktifan cron. Belum ada notifikasi eksternal.

### Harian

- [ ] Jalankan `npm run backup:healthcheck`; pastikan exit 0 (exit 1 = insiden).
- [ ] Tinjau `backup-status.json`; pastikan backup terbaru < 25 jam dan berupa `.db.gz.age`.
- [ ] Pastikan sidecar `.sha256` ada dan `sha256sum -c` lolos.
- [ ] Pastikan symlink `latest.db.gz.age` / `previous.db.gz.age` menunjuk ke ciphertext.
- [ ] Pastikan offsite sukses **dan** hash readback cocok (atau `--local-only` disengajakan).
- [ ] Pastikan **tidak ada file `.db` atau `.gz` plaintext** di direktori backup final, cloud, flashdisk, maupun target symlink.
- [ ] Pastikan `.tmp` bersih; artefak stale > 24 jam masuk log sweeper.

### Mingguan

- [ ] Review ukuran backup dan pertumbuhan DB.
- [ ] Review kegagalan sync perangkat kasir.

### Bulanan

- [ ] Restore drill ke DB temporer.
- [ ] Verifikasi `PRAGMA integrity_check`, row counts, smoke baca UI/API.
- [ ] Uji akses kunci: lihat [BACKUP-KEY-RUNBOOK.md](./BACKUP-KEY-RUNBOOK.md) dan catat pemegang kunci.

### Setelah perubahan schema besar

- [ ] Pastikan migration/baseline terdokumentasi.
- [ ] Jalankan drill restore tambahan.
- [ ] Verifikasi manifest mencatat migration list/hash schema terbaru.

### Setelah pengaktifan cron (Owner review)

- [x] Ukur durasi drill sebagai bukti RPO ≤ 1 jam / RTO ≤ 30 menit — **LULUS terukur 5 Des 2026**: backup 1,11 s; restore 1,06 s; gabungan ~2,17 s ≤ 1800 s (laporan `/home/ferrymorrisey/pos-backups/drill-report.txt`, di luar repo). Ulangi berkala.
