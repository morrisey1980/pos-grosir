# Checklist Operasional Backup — POS Grosir

> Pendamping [BACKUP-PLAN.md](./BACKUP-PLAN.md) dan [BACKUP-KEY-RUNBOOK.md](./BACKUP-KEY-RUNBOOK.md).  
> Status per 30 Nov 2026: biner `age`/`age-keygen`/`rclone` dan keypair `age` sudah tersedia, recipient sudah diisi; **cron tetap template dan belum aktif**; **belum ada notifikasi eksternal**; **produksi belum siap** dinyatakan.  
> Zona waktu operasi: `Asia/Jakarta`. Semua path di bawah mengikuti path kanonik di `BACKUP-PLAN.md` §4/§8.

## 1. Status saat ini

| Item | Status saat ini | Konsekuensi operasional |
|---|---|---|
| Script backup/verify/restore/prune/healthcheck | Terimplementasi | Bisa diuji manual, belum terjadwal. |
| Template cron `deploy/pos-backup.cron` | Disiapkan, **belum dipasang** | Tidak ada snapshot otomatis; jangan menganggap RPO berjalan. Path flashdisk `/mnt/pos-flashdisk` sudah dipilih Owner; mount belum diverifikasi di host produksi. |
| Notifikasi eksternal (email/webhook/Telegram) | **Belum ada** | `backup:healthcheck` hanya exit 0/1 dan menulis log; harus dicek manual. |
| Biner `age` v1.3.2 / `age-keygen` / `rclone` v1.76.0 | Terpasang di `/home/ferrymorrisey/.local/bin/` (dilaporkan Owner) | Path absolut dicantumkan di template cron dan `.env.example` lewat `BACKUP_AGE_BIN` / `BACKUP_RCLONE_BIN`; tidak bergantung pada `PATH` cron. |
| Keypair `age` | Sudah digenerate; recipient `age1qyms6vtfh8vzd2ffpk73asrkep5vyfz6tp3mekjly6z6n5k8k93s0ca309` sudah diisi di template cron dan `.env.example` | Recipient adalah public key, aman di repo. |
| Identity `age` | File 0600 lokal `/home/ferrymorrisey/.local/share/pos/age.key` bersifat **sementara** (dilaporkan Owner) | Wajib dipindahkan ke password manager Owner + 1 cadangan; isi/private key tidak pernah masuk repo, `.env`, `.env.example`, log, atau direktori backup. |
| Kredensial remote `pos-backup:` | Menunggu Owner di `/etc/pos/rclone.conf` | Template mengarah ke config itu; jangan simpan token di repo. |
| SSH key GitHub | `~/.ssh/id_ed25519_pos.pub` sudah digenerate (dilaporkan Owner) | Hanya public key yang tercatat; private key tidak ditampilkan maupun disimpan di repo. |
| RPO ≤ 1 jam / RTO ≤ 30 menit | Target, belum terukur | Perlu cron aktif + drill terukur sebelum boleh dilaporkan tercapai. |
| Kesiapan produksi | **Belum siap** | Checklist ini harus selesai dan di-approve Owner lebih dulu. |

## 2. Kenapa checklist ini diperlukan

Cron tidak mewarisi environment shell login atau `.env`, sehingga secret/config harus tersedia secara eksplisit di host sebelum job dipasang. Lebih penting lagi, backup mengandung data sensitif (`costPrice`, `margin`, pelanggan, audit): recipient salah atau identity tidak tersedia akan menghasilkan snapshot yang tidak bisa dipulihkan, atau situasi di mana backup sukses tetapi restore gagal. Karena itu pengujian manual dan pelengkapan kunci **mendahului** pengaktifan jadwal.

## 3. Sebelum cron aktif — checklist Owner

### A. Alat, kunci, dan recipient

- [x] Biner tersedia (dilaporkan Owner): `age` v1.3.2 di `/home/ferrymorrisey/.local/bin/age`, `age-keygen` di `/home/ferrymorrisey/.local/bin/age-keygen`, dan `rclone` v1.76.0 di `/home/ferrymorrisey/.local/bin/rclone`. Keduanya dirujuk eksplisit oleh `BACKUP_AGE_BIN` / `BACKUP_RCLONE_BIN`; tidak menambah dependency aplikasi Node.
- [x] Keypair `age` sudah digenerate; recipient aktif `age1qyms6vtfh8vzd2ffpk73asrkep5vyfz6tp3mekjly6z6n5k8k93s0ca309` sudah diisi di `deploy/pos-backup.cron` dan `.env.example`. Recipient adalah public key; private key tidak pernah ditampilkan atau disimpan di repo.
- [ ] Pindahkan identity dari file 0600 lokal sementara `/home/ferrymorrisey/.local/share/pos/age.key` ke password manager Owner **dan** satu salinan cadangan yang disetujui, lalu hapus file sementara setelah tersimpan aman. Catat pemegang cadangan dan medianya; jangan mengarang identitas.
- [x] SSH key GitHub untuk Owner sudah digenerate: public key di `~/.ssh/id_ed25519_pos.pub` (dilaporkan Owner). Private key tidak dicatat di sini.
- [x] Placeholder Owner sudah diisi pada 5 Des 2026: Ferry Morrissey (pemegang utama & cadangan), Bitwarden (password manager), flashdisk fisik (media offline).
- [ ] Gunakan `BACKUP_AGE_IDENTITY_FILE` **hanya sebagai path file 0600**, bukan literal kunci. Path lokal di atas bersifat sementara; setelah identity tersimpan di password manager, tulis sementara dari sana ke file di luar repo/direktori backup saat `verify`/`restore`, lalu hapus setelah selesai:

  ```bash
  set -euo pipefail
  umask 077
  export BACKUP_AGE_IDENTITY_FILE=<PATH_FILE_IDENTITY_0600_DARI_PASSWORD_MANAGER>
  chmod 600 "$BACKUP_AGE_IDENTITY_FILE"
  trap 'rm -f "$BACKUP_AGE_IDENTITY_FILE"' EXIT
  ```

- [x] `BACKUP_AGE_RECIPIENT` di `deploy/pos-backup.cron` dan `.env.example` sudah berisi recipient milik Owner di atas (bukan `age1...` contoh dari dokumentasi). Private key, passphrase, dan identity tidak boleh masuk repo, `.env`, atau `.env.example`.

### B. Akses offsite dan flashdisk

- [ ] Buat `/etc/pos/rclone.conf` dengan remote bernama `pos-backup:` sesuai provider pilihan Owner. Token/API key diisi langsung oleh Owner di file tersebut; **jangan** menyimpan kredensial di repo, `.env`, `.env.example`, log, atau direktori backup.
- [ ] Batasi izin config: `chmod 600 /etc/pos/rclone.conf`, lalu pastikan hanya user job backup yang bisa membacanya.
- [x] Path flashdisk final sudah dipilih Owner: `/mnt/pos-flashdisk`. Nilai `BACKUP_FLASHDISK_DIR` di template cron dan `.env.example` sudah memakai path itu (bukan contoh `/mnt/pos-backup` dari `scripts/lib/artifacts.ts`).
- [ ] Verifikasi mount di host produksi dan pastikan stabil setelah reboot: `test -d /mnt/pos-flashdisk`. Ini belum dilakukan; jangan pasang cron sebelum lolos.
- [ ] Pastikan direktori log ada dan privat: `/var/backups/pos/logs` dengan izin `0700`. Semua stdout/stderr job cron di-template menuju `/var/backups/pos/logs/backup.log`.
- [ ] Pastikan `BACKUP_DIR=/var/backups/pos` dan `BACKUP_DB_PATH=/var/lib/pos/pos.db` sesuai deployment nyata; keduanya di luar web root/repo.

### C. Isi template cron (tanpa mengaktifkannya)

- [x] Root repo di `deploy/pos-backup.cron` sudah diisi: `/home/ferrymorrisey/pos-grosir` (host saat ini). Owner boleh menggantinya bila host produksi berbeda; verifikasi Owner dan approval pemasangan tetap wajib.
- [ ] Verifikasi nilai template: `CRON_TZ=Asia/Jakarta`, `BACKUP_MAX_STATUS_AGE_HOURS=25`, `BACKUP_RCLONE_CONFIG=/etc/pos/rclone.conf`, `BACKUP_CLOUD_REMOTE=pos-backup:`, `BACKUP_AGE_BIN=/home/ferrymorrisey/.local/bin/age`, `BACKUP_RCLONE_BIN=/home/ferrymorrisey/.local/bin/rclone`, recipient age yang sudah diisi, `BACKUP_FLASHDISK_DIR=/mnt/pos-flashdisk`, dan kelima jadwal (hourly 08:00–20:00, daily 20:05, weekly 20:10, monthly 20:15, healthcheck 08:30). Mount flashdisk belum diverifikasi di host produksi.
- [ ] Jadwal ini mengikuti keputusan Owner untuk jam operasi 08:00–20:00 WIB; ia sengaja berbeda dari contoh lama di `BACKUP-PLAN.md` §7 (daily 23:59, weekly/monthly 02:00, healthcheck 08:00). `BACKUP-PLAN.md` tidak diubah dalam pekerjaan ini.
- [ ] Pastikan file template tetap tidak dipasang sampai langkah §5 selesai. Menyimpan file di `deploy/` tidak menjadikan job berjalan.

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
npm run backup:restore -- --to /var/backups/pos/restore-tmp/restore.db
if npm run backup:healthcheck; then echo "healthcheck: OK"; else echo "healthcheck: GAGAL — perlakukan sebagai insiden"; fi
npm run backup:prune
```

- [ ] `backup:hourly`: snapshot `.db.gz.age` terbit, sidecar `.sha256` lolos `sha256sum -c`, manifest valid, guard ukuran/row count lolos, plaintext `.db`/`.gz` tidak tertinggal di direktori final.
- [ ] `backup:verify`: integritas dan checksum cocok; uji dekripsi dengan identity 0600 berhasil.
- [ ] `backup:restore`: DB temporer di `/var/backups/pos/restore-tmp/` lolos `PRAGMA integrity_check`, `plaintextSha256`, dan perbandingan row count dengan manifest. **Jangan** menjalankan `--promote` pada tahap ini.
- [ ] `backup:healthcheck`: exit 0. Exit 1 = insiden; belum ada notifikasi eksternal, jadi baca `/var/backups/pos/logs/backup.log` dan `backup-status.json` secara manual.
- [ ] `backup:prune`: hanya jalankan bila `lastSuccessAt` lebih muda dari 25 jam (`BACKUP_MAX_STATUS_AGE_HOURS=25`). Jika lebih tua, **jangan prune** dan eskalasi.
- [ ] Uji readback offsite: hash ciphertext hasil `rclone cat pos-backup:...` cocok dengan sidecar dan `ciphertextSha256` di manifest; upload saja tidak cukup.
- [ ] Pastikan tidak ada `.db`/`.gz` plaintext di `hourly/`, `daily/`, `weekly/`, `monthly/`, cloud, flashdisk, maupun target symlink.

## 4. Pemeriksaan harian sampai cron aktif

- [ ] Jalankan `npm run backup:healthcheck` dan catat exit code; tidak ada notifikasi eksternal yang akan mengingatkan.
- [ ] Tinjau `backup-status.json`: `lastSuccessAt` < 25 jam, `lastIntegrity=ok`, offsite sukses **dan** readback cocok.
- [ ] Cek symlink `latest.db.gz.age` / `previous.db.gz.age` tetap menunjuk ke ciphertext.
- [ ] Cek antrean offline kasir sudah kosong sebelum tutup shift; backup server tidak menyelamatkan transaksi yang belum tersinkron (lihat `BACKUP-PLAN.md` §10).

## 5. Setelah Owner approve

- [ ] Owner memberikan approval tertulis untuk pengaktifan jadwal **setelah** semua item §3 dan §4 lolos.
- [ ] Owner memasang `deploy/pos-backup.cron` ke scheduler cron host menggunakan mekanisme yang dipilih Owner. Template ini **tidak** melakukan pemasangan atau pengaktifan otomatis.
- [ ] Amati satu siklus penuh: hourly, daily, lalu weekly/monthly sesuai hari; verifikasi `backup-status.json` dan log setelah tiap job.
- [ ] Lakukan drill RPO/RTO **terukur**: catat waktu backup sukses terakhir sebelum insiden simulasi, durasi restore ke DB temporer sampai smoke baca UI/API lolos, serta bottleneck (download offsite, dekripsi, verifikasi, restart).
- [ ] Bandingkan hasil drill dengan target RPO ≤ 1 jam dan RTO ≤ 30 menit. Sebelum ada bukti terukur, keduanya tetap **target**, bukan capaian.
- [ ] Ulangi drill bulanan dan uji akses kunci sesuai `BACKUP-PLAN.md` §8 serta `BACKUP-KEY-RUNBOOK.md` §5.

## 6. Input yang masih harus diberikan Owner

| Input | Dipakai di | Status |
|---|---|---|
| Root repo | `/home/ferrymorrisey/pos-grosir` di template cron (host saat ini) | Sudah diisi; Owner wajib verifikasi dan mengganti bila host produksi berbeda. Pemasangan cron masih menunggu approval |
| Biner `age` / `age-keygen` / `rclone` | `BACKUP_AGE_BIN` / `BACKUP_RCLONE_BIN` | Sudah tersedia di `/home/ferrymorrisey/.local/bin/` dan terisi |
| Recipient `age` aktif | `BACKUP_AGE_RECIPIENT` | Sudah tersedia dan terisi (public key) |
| Identity 0600 lokal sementara | `BACKUP_AGE_IDENTITY_FILE` (hanya env proses saat verify/restore) | Tersedia; wajib dipindahkan ke password manager Owner + 1 cadangan, lalu file sementara dihapus |
| Nama entry password manager + pemegang cadangan + lokasi offline | §2 BACKUP-KEY-RUNBOOK.md | Terisi — Ferry Morrissey / Bitwarden / flashdisk fisik (5 Des 2026) |
| SSH key GitHub (public) | `~/.ssh/id_ed25519_pos.pub` | Sudah digenerate; private key tidak dicatat |
| Path flashdisk | `BACKUP_FLASHDISK_DIR` | `/mnt/pos-flashdisk` sudah dipilih Owner; mount belum diverifikasi di host produksi |
| Kredensial remote `pos-backup:` | `/etc/pos/rclone.conf` (di luar repo) | Menunggu Owner |
| Approval pengaktifan cron | §5 dokumen ini | Menunggu Owner |

> Karena input di atas belum lengkap, dokumen ini **tidak** menyatakan backup produksi siap, cron berjalan, atau RPO/RTO tercapai.
