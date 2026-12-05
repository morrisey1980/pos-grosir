# Checklist Operasional Backup — POS Grosir

> Pendamping [BACKUP-PLAN.md](./BACKUP-PLAN.md) dan [BACKUP-KEY-RUNBOOK.md](./BACKUP-KEY-RUNBOOK.md).  
> Status per **5 Des 2026**: **cron terpasang via crontab user** (hourly 08:00–20:00 WIB + healthcheck 20:30, wrapper di `/home/ferrymorrisey/.local/bin/`), **offsite Google Drive aktif** dengan readback hash identik, **drill RPO/RTO LULUS terukur**, flashdisk terpasang & terverifikasi, kunci age sudah dites.
> **Masih terbuka:** notifikasi eksternal (ditunda Owner), crontab di luar jam operasional (menunggu Owner), `APP_ORIGIN`/`ALLOWED_ORIGINS` kosong, client_id rclone sendiri (shared akan pensiun 2026).
> Zona waktu operasi: `Asia/Jakarta`. Semua path di bawah adalah **path kanonik aktual** host saat ini (tanpa sudo).

## 1. Status saat ini

| Item | Status saat ini | Konsekuensi operasional |
|---|---|---|
| Script backup/verify/restore/prune/healthcheck | Terimplementasi | Berjalan terjadwal lewat wrapper; bisa juga dijalankan manual. |
| Jadwal backup | **Terpasang via crontab user** (BUKAN `/etc/cron.d` — host tanpa sudo): `0 8-20 * * * /home/ferrymorrisey/.local/bin/pos-backup-run.sh hourly` dan `30 20 * * * /home/ferrymorrisey/.local/bin/pos-backup-healthcheck.sh` | Snapshot hourly berjalan 08:00–20:00 WIB (13 run/hari) → RPO maks 1 jam di jam operasional. Jeda 20:00–08:00 bisa ~12 jam — **crontab malam menunggu keputusan Owner**. `CRON_TZ=Asia/Jakarta` dicatat, tetapi Ubuntu cron 3.0pl1 tidak memakainya untuk parsing; jam sistem sudah Asia/Jakarta — jangan konversi ke UTC. |
| Template cron `deploy/pos-backup.cron` | Tetap **template** — mekanisme yang aktif adalah crontab user + wrapper di atas, **bukan file ini** | Berguna sebagai referensi pemasangan host lain; menyimpan file di `deploy/` tidak menjadikan job berjalan. |
| Notifikasi eksternal (email/webhook/Telegram) | **Belum ada** (ditunda Owner) | `backup:healthcheck` hanya exit 0/1 dan menulis log; kegagalan harus dicek manual. |
| Biner `age` v1.3.2 / `age-keygen` / `rclone` v1.76.0 | Terpasang di `/home/ferrymorrisey/.local/bin/` | Path absolut dipakai via `BACKUP_AGE_BIN` / `BACKUP_RCLONE_BIN`; tidak bergantung pada `PATH` cron. |
| Keypair `age` | Sudah digenerate; recipient `age1qyms6vtfh8vzd2ffpk73asrkep5vyfz6tp3mekjly6z6n5k8k93s0ca309` terisi di template cron dan `.env.example` | Recipient adalah public key, aman di repo. |
| Identity `age` | **Sudah dites** — disimpan di password manager (Bitwarden) + cadangan flashdisk fisik; file 0600 hanya ditulis sementara saat `verify`/`restore` | Isi/private key tidak pernah masuk repo, `.env`, `.env.example`, log, atau direktori backup. |
| Kredensial remote `pos-backup:` | **Aktif** di `/home/ferrymorrisey/.config/rclone/rclone.conf` (mode 600, milik user, di luar repo); remote Google Drive dengan scope `drive.file` | Jangan simpan token di repo. **Catatan:** masih memakai shared client_id rclone — perlu client_id sendiri sebelum shared pensiun 2026. |
| Offsite Google Drive | **Aktif & terverifikasi**: `integrity=ok offsite=ok`, readback hash identik (healthcheck sha256; kecocokan md5 juga pernah diverifikasi manual), healthcheck `PASS … offsite_readback=ok plaintext_final=0` | Readback hash (bukan sekadar upload) sudah dibuktikan; hash cloud identik dengan sidecar lokal. |
| Flashdisk | **Terpasang & terverifikasi** di `/media/ferrymorrisey/786B-E7BB/pos` (auto-mount desktop; tanpa sudo). Path flashdisk yang pernah tertulis di dokumen lama tidak pernah ada di host ini | Mount diverifikasi dengan `test -d`; ulangi verifikasi setelah reboot. |
| RPO ≤ 1 jam / RTO ≤ 30 menit | **Drill LULUS terukur 5 Des 2026**: backup 1,11 s; restore 1,06 s; gabungan ~2,17 s ≤ 1800 s | Laporan: `/home/ferrymorrisey/pos-backups/drill-report.txt` (di luar repo). RPO efektif maks 1 jam pada jam operasional; jeda malam bisa ~12 jam (crontab malam menunggu Owner). |
| `APP_ORIGIN` / `ALLOWED_ORIGINS` | **Kosong** — belum diisi | CSRF fallback ke origin request (mode dev/LAN, kurang ketat untuk produksi). |
| `AUDIT_SECRET` | Sudah terisi di `.env` lokal | Jangan pernah menaruh nilainya di repo atau `.env.example`. |
| Kesiapan produksi | **Belum siap** | Sisa item terbuka di bawah harus diselesaikan/di-approve Owner. |

## 2. Kenapa checklist ini diperlukan

Cron tidak mewarisi environment shell login atau `.env`, sehingga secret/config harus tersedia secara eksplisit di host sebelum job dipasang. Lebih penting lagi, backup mengandung data sensitif (`costPrice`, `margin`, pelanggan, audit): recipient salah atau identity tidak tersedia akan menghasilkan snapshot yang tidak bisa dipulihkan, atau situasi di mana backup sukses tetapi restore gagal. Karena itu pengujian manual dan pelengkapan kunci **mendahului** pengaktifan jadwal.

## 3. Sebelum cron aktif — checklist Owner

> Catatan 5 Des 2026: sebagian besar item di §3 ini **sudah selesai** dan cron jam operasional **sudah aktif**. Bagian ini dipertahankan sebagai rekam jejak bukti; item yang belum tetap terbuka.

### A. Alat, kunci, dan recipient

- [x] Biner tersedia (dilaporkan Owner): `age` v1.3.2 di `/home/ferrymorrisey/.local/bin/age`, `age-keygen` di `/home/ferrymorrisey/.local/bin/age-keygen`, dan `rclone` v1.76.0 di `/home/ferrymorrisey/.local/bin/rclone`. Keduanya dirujuk eksplisit oleh `BACKUP_AGE_BIN` / `BACKUP_RCLONE_BIN`; tidak menambah dependency aplikasi Node.
- [x] Keypair `age` sudah digenerate; recipient aktif `age1qyms6vtfh8vzd2ffpk73asrkep5vyfz6tp3mekjly6z6n5k8k93s0ca309` sudah diisi di `deploy/pos-backup.cron` dan `.env.example`. Recipient adalah public key; private key tidak pernah ditampilkan atau disimpan di repo.
- [x] Identity sudah dipindahkan dari file 0600 lokal sementara ke password manager Owner (Bitwarden) **dan** satu salinan cadangan di flashdisk fisik; **kunci sudah dites** (uji akses utama + cadangan). Pemegang tercatat di §6.
- [x] SSH key GitHub untuk Owner sudah digenerate: public key di `~/.ssh/id_ed25519_pos.pub` (dilaporkan Owner). Private key tidak dicatat di sini.
- [x] Placeholder Owner sudah diisi pada 5 Des 2026: Ferry Morrissey (pemegang utama & cadangan), Bitwarden (password manager), flashdisk fisik (media offline).
- [x] `BACKUP_AGE_IDENTITY_FILE` hanya dipakai sebagai path file 0600 (bukan literal kunci); prosedur penulisan sementara dari password manager berikut pembersihannya sudah dites:

  ```bash
  set -euo pipefail
  umask 077
  export BACKUP_AGE_IDENTITY_FILE=<PATH_FILE_IDENTITY_0600_DARI_PASSWORD_MANAGER>
  chmod 600 "$BACKUP_AGE_IDENTITY_FILE"
  trap 'rm -f "$BACKUP_AGE_IDENTITY_FILE"' EXIT
  ```

- [x] `BACKUP_AGE_RECIPIENT` di `deploy/pos-backup.cron` dan `.env.example` sudah berisi recipient milik Owner di atas (bukan `age1...` contoh dari dokumentasi). Private key, passphrase, dan identity tidak boleh masuk repo, `.env`, atau `.env.example`.

### B. Akses offsite dan flashdisk

- [x] Config rclone dibuat di `/home/ferrymorrisey/.config/rclone/rclone.conf` (di luar repo, mode 600) dengan remote `pos-backup:` (Google Drive, scope `drive.file`). Token diisi langsung oleh Owner; **tidak** ada kredensial di repo, `.env`, `.env.example`, log, atau direktori backup.
- [x] Izin config dibatasi: mode `600`, hanya user job backup yang bisa membacanya.
- [x] Path flashdisk final: `/media/ferrymorrisey/786B-E7BB/pos` (auto-mount desktop; tanpa sudo). Nilai `BACKUP_FLASHDISK_DIR` di template cron dan `.env.example` sudah memakai path itu (bukan path mount lama yang pernah tertulis di dokumen — path itu tidak pernah ada di host ini).
- [x] Mount flashdisk diverifikasi: `test -d /media/ferrymorrisey/786B-E7BB/pos` lolos; offsite/flashdisk terbukti berfungsi (lihat status offsite di §1). Ulangi setelah reboot.
- [x] Direktori log ada dan privat: `/home/ferrymorrisey/pos-backups/logs` (izin `0700`); stdout/stderr job diarahkan ke `/home/ferrymorrisey/pos-backups/logs/backup.log`.
- [x] `BACKUP_DIR=/home/ferrymorrisey/pos-backups` dan `BACKUP_DB_PATH=/home/ferrymorrisey/pos-grosir/prisma/dev.db` sesuai deployment nyata; keduanya di luar web root/repo.

### C. Isi template cron (tanpa mengaktifkannya)

- [x] Root repo di `deploy/pos-backup.cron` sudah diisi: `/home/ferrymorrisey/pos-grosir` (host saat ini). Owner boleh menggantinya bila host produksi berbeda.
- [x] Verifikasi nilai template: `CRON_TZ=Asia/Jakarta`, `BACKUP_MAX_STATUS_AGE_HOURS=25`, `BACKUP_RCLONE_CONFIG=/home/ferrymorrisey/.config/rclone/rclone.conf`, `BACKUP_CLOUD_REMOTE=pos-backup:`, `BACKUP_AGE_BIN=/home/ferrymorrisey/.local/bin/age`, `BACKUP_RCLONE_BIN=/home/ferrymorrisey/.local/bin/rclone`, recipient age yang sudah diisi, `BACKUP_FLASHDISK_DIR=/media/ferrymorrisey/786B-E7BB/pos`, `BACKUP_DIR=/home/ferrymorrisey/pos-backups`, `BACKUP_DB_PATH=/home/ferrymorrisey/pos-grosir/prisma/dev.db`, dan kelima jadwal (hourly 08:00–20:00, daily 20:05, weekly 20:10, monthly 20:15, healthcheck 08:30).
- [x] Jadwal template mengikuti keputusan Owner untuk jam operasi 08:00–20:00 WIB; ia sengaja berbeda dari contoh lama di `BACKUP-PLAN.md` §7 (daily 23:59, weekly/monthly 02:00, healthcheck 08:00).
- [x] File template tetap tidak dipasang. Menyimpan file di `deploy/` tidak menjadikan job berjalan — **mekanisme aktif adalah crontab user + wrapper** (lihat §1).

### D. Uji manual sebelum ada jadwal

Jalankan dari root repo dengan environment produksi yang sudah diisi. `backup:restore` di bawah **sengaja tanpa `--promote`** agar hanya menulis ke DB temporer.

```bash
cd /home/ferrymorrisey/pos-grosir
umask 077
export BACKUP_AGE_IDENTITY_FILE=<PATH_FILE_IDENTITY_0600_DARI_PASSWORD_MANAGER>
chmod 600 "$BACKUP_AGE_IDENTITY_FILE"
trap 'rm -f "$BACKUP_AGE_IDENTITY_FILE"' EXIT

npm run backup:hourly
npm run backup:verify
npm run backup:restore -- --to /home/ferrymorrisey/pos-backups/restore-tmp/restore.db
if npm run backup:healthcheck; then echo "healthcheck: OK"; else echo "healthcheck: GAGAL — perlakukan sebagai insiden"; fi
npm run backup:prune
```

- [x] `backup:hourly`: snapshot `.db.gz.age` terbit, sidecar `.sha256` lolos `sha256sum -c`, manifest valid, guard ukuran/row count lolos, plaintext `.db`/`.gz` tidak tertinggal di direktori final. Terbukti dari drill 5 Des 2026 (ciphertext 28086 byte; rowCounts Sale=5 Product=6 Customer=3 AuditLog=64).
- [x] `backup:verify`: integritas dan checksum cocok (`integrity=ok`); uji dekripsi dengan identity 0600 berhasil.
- [x] `backup:restore`: DB temporer lolos `PRAGMA integrity_check`, `plaintextSha256`, dan perbandingan row count dengan manifest. Tidak ada `--promote` yang dijalankan. **Drill RPO/RTO LULUS 5 Des 2026** (backup 1,11 s; restore 1,06 s; gabungan ~2,17 s ≤ 1800 s).
- [x] `backup:healthcheck`: exit 0 — `PASS … offsite_readback=ok plaintext_final=0`. Masih tanpa notifikasi eksternal, jadi kegagalan tetap harus dibaca manual dari log dan `backup-status.json`.
- [ ] `backup:prune`: hanya jalankan bila `lastSuccessAt` lebih muda dari 25 jam (`BACKUP_MAX_STATUS_AGE_HOURS=25`). Jika lebih tua, **jangan prune** dan eskalasi. Berlaku terus-menerus sebagai aturan operasional.
- [x] Uji readback offsite: hash ciphertext hasil `rclone cat pos-backup:...` cocok dengan sidecar dan `ciphertextSha256` di manifest — readback hash identik (healthcheck sha256; kecocokan md5 juga pernah diverifikasi manual). Upload saja tidak cukup.
- [x] Tidak ada `.db`/`.gz` plaintext di `hourly/`, `daily/`, `weekly/`, `monthly/`, cloud, flashdisk, maupun target symlink (`plaintext_final=0`).

## 4. Pemeriksaan harian (cron aktif, tanpa notifikasi)

- [ ] Jalankan `npm run backup:healthcheck` bila perlu di luar jadwal 20:30 dan catat exit code; **tidak ada notifikasi eksternal** yang akan mengingatkan.
- [ ] Tinjau `backup-status.json`: `lastSuccessAt` < 25 jam, `lastIntegrity=ok`, offsite sukses **dan** readback cocok.
- [ ] Cek symlink `latest.db.gz.age` / `previous.db.gz.age` tetap menunjuk ke ciphertext.
- [ ] Cek antrean offline kasir sudah kosong sebelum tutup shift; backup server tidak menyelamatkan transaksi yang belum tersinkron (lihat `BACKUP-PLAN.md` §10).

## 5. Setelah Owner approve

- [ ] Owner memberikan approval tertulis untuk **crontab di luar jam operasional** (malam) — hourly jam operasional sudah berjalan; jeda 20:00–08:00 masih ~12 jam.
- [x] Cron jam operasional dipasang oleh Owner via **crontab user** (BUKAN `/etc/cron.d` — host tanpa sudo): `0 8-20 * * * …/pos-backup-run.sh hourly` dan `30 20 * * * …/pos-backup-healthcheck.sh`.
- [x] Amati siklus hourly + healthcheck: `backup-status.json` dan log menunjukkan sukses (drill dan healthcheck `PASS` pada 5 Des 2026). Siklus daily/weekly/monthly **belum** ada di crontab aktif.
- [x] Drill RPO/RTO **terukur** dilakukan 5 Des 2026: backup 1,11 s; restore 1,06 s; gabungan ~2,17 s ≤ 1800 s → **LULUS**. Laporan: `/home/ferrymorrisey/pos-backups/drill-report.txt` (di luar repo).
- [x] Hasil drill dibandingkan dengan target RPO ≤ 1 jam dan RTO ≤ 30 menit → **LULUS** (gabungan ~2,17 s vs 1800 s).
- [ ] Ulangi drill bulanan dan uji akses kunci sesuai `BACKUP-KEY-RUNBOOK.md` §5. Uji akses kunci pertama sudah lolos; jadwal pengulangan menunggu prosedur bulanan.

## 6. Input yang masih harus diberikan Owner

| Input | Dipakai di | Status |
|---|---|---|
| Root repo | `/home/ferrymorrisey/pos-grosir` di template cron (host saat ini) | Sudah diisi; Owner wajib verifikasi dan mengganti bila host produksi berbeda. |
| Biner `age` / `age-keygen` / `rclone` | `BACKUP_AGE_BIN` / `BACKUP_RCLONE_BIN` | Sudah tersedia di `/home/ferrymorrisey/.local/bin/` dan terisi |
| Recipient `age` aktif | `BACKUP_AGE_RECIPIENT` | Sudah tersedia dan terisi (public key) |
| Identity 0600 (penulisan sementara) | `BACKUP_AGE_IDENTITY_FILE` (hanya env proses saat verify/restore) | Sudah dites — identity di Bitwarden + cadangan flashdisk fisik; file sementara ditulis/hapus saat `verify`/`restore` |
| Nama entry password manager + pemegang cadangan + lokasi offline | §2 BACKUP-KEY-RUNBOOK.md | Terisi — Ferry Morrissey / Bitwarden / flashdisk fisik (5 Des 2026) |
| SSH key GitHub (public) | `~/.ssh/id_ed25519_pos.pub` | Sudah digenerate; private key tidak dicatat |
| Path flashdisk | `BACKUP_FLASHDISK_DIR` | `/media/ferrymorrisey/786B-E7BB/pos` — terpasang & terverifikasi |
| Kredensial remote `pos-backup:` | `/home/ferrymorrisey/.config/rclone/rclone.conf` (di luar repo, mode 600) | Aktif; offsite Google Drive terverifikasi (readback hash identik; healthcheck sha256, kecocokan md5 juga pernah diverifikasi manual) |
| Approval crontab di luar jam operasional | §5 dokumen ini | **Menunggu Owner** (crontab malam belum dipasang) |
| Notifikasi eksternal | §1 dokumen ini | **Menunggu Owner** (ditunda) |
| `APP_ORIGIN` / `ALLOWED_ORIGINS` | `.env` aplikasi | **Kosong** — belum diisi |
| Client_id rclone sendiri | config rclone | **Belum ada** — masih memakai shared client_id yang akan pensiun 2026 |

## 7. Item yang masih terbuka

- [ ] **Notifikasi eksternal** (email/webhook/Telegram) — ditunda keputusan Owner; sampai ada, kegagalan healthcheck hanya terlihat lewat exit code dan log.
- [ ] **Crontab di luar jam operasional** (20:00–08:00) — menunggu keputusan Owner; sampai terpasang, RPO malam bisa ~12 jam.
- [ ] **`APP_ORIGIN` / `ALLOWED_ORIGINS`** — masih kosong; allowlist origin untuk mutasi belum aktif (CSRF fallback ke origin request).
- [ ] **Client_id rclone sendiri** — masih memakai shared client_id yang akan pensiun pada 2026; siapkan client_id milik sendiri sebelum pensiun.
- [ ] **Drill bulanan berikutnya** — ulangi sesuai `BACKUP-PLAN.md` §8 dan `BACKUP-KEY-RUNBOOK.md` §5.

> Karena item di atas belum lengkap, dokumen ini **tidak** menyatakan produksi siap. Namun jalur backup jam operasional **sudah berjalan dan terverifikasi**: cron terpasang, offsite readback cocok, dan drill RPO/RTO LULUS (5 Des 2026).
