# Runbook Kunci Backup (`age`) — POS Grosir

> Dokumen operasional untuk pemegang kunci. Melengkapi [BACKUP-PLAN.md](./BACKUP-PLAN.md).  
> Status: prosedur disetujui dalam paket "default aman" 30 Nov 2026; terimplementasi. Per **5 Des 2026**: cron jam operasional aktif (crontab user), offsite aktif, kunci sudah dites, drill RPO/RTO LULUS. Masih menunggu Owner: notifikasi eksternal, crontab di luar jam operasional. **Bukan bukti produksi siap.**
> Zona waktu operasi: `Asia/Jakarta`.

## 1. Prinsip penyimpanan identity

- Identity `age` (private key / passphrase) **hanya diambil dari password manager dan ditulis sementara ke file 0600**; env proses hanya berisi **path** file tersebut lewat `BACKUP_AGE_IDENTITY_FILE`, bukan literal kunci. Ini menghindari kebocoran kunci lewat environment dump, `ps`, atau shell history.
- File identity sementara berada di luar repo dan direktori backup, dibuat dengan `umask 077`, lalu dihapus setelah selesai (disarankan `trap ... EXIT`).
- Identity **tidak pernah** disimpan di:
  - repo/git (termasuk branch, commit, atau artifact CI);
  - `.env`, `.env.local`, `.env.example`, atau file konfigurasi aplikasi lain;
  - direktori backup (`hourly/`, `daily/`, `weekly/`, `monthly/`, `previous/`, `.tmp/`);
  - bucket/cloud, flashdisk, log, atau chat;
  - symlink `latest.db.gz.age` / `previous.db.gz.age` maupun targetnya.
- Remote `rclone` dibaca dari `RCLONE_CONFIG` (host ini: `/home/ferrymorrisey/.config/rclone/rclone.conf`, mode 600, di luar repo) atau override `BACKUP_RCLONE_CONFIG`; itu adalah konfigurasi **akses**, bukan identity dekripsi.
- Proses backup hanya membutuhkan **recipient** (`age1...`) untuk enkripsi. Proses restore/dekripsi membutuhkan **path file identity** dari secret store lewat `BACKUP_AGE_IDENTITY_FILE` (atau flag `--identity` pada `scripts/restore.ts` / `scripts/verify-backup.ts`).
- Jangan menempelkan literal kunci ke perintah atau variabel env; yang dicatat di shell history cukup path file sementara.

```bash
set -euo pipefail
umask 077
# Tulis sementara identity dari password manager Owner Bitwarden milik Ferry Morrissey ke file 0600 di luar repo/direktori backup.
export BACKUP_AGE_IDENTITY_FILE=/secure/path/age.key   # ganti sesuai path aman di luar repo/direktori backup; jangan tulis kunci di sini
<perintah-pengambilan-dari-password-manager> > "$BACKUP_AGE_IDENTITY_FILE"
chmod 600 "$BACKUP_AGE_IDENTITY_FILE"
trap 'rm -f "$BACKUP_AGE_IDENTITY_FILE"' EXIT

age -d -i "$BACKUP_AGE_IDENTITY_FILE" -o <PATH_RESTORE_TMP>/restore.db.gz \
  <PATH_RESTORE_TMP>/pos-YYYYMMDD-HHMMSS.db.gz.age
```

## 2. Lokasi salinan & pemegang

| Salinan | Lokasi / identitas | Pemegang | Catatan |
|---|---|---|---|
| Utama | Password manager Owner — Bitwarden milik Ferry Morrissey | Owner Ferry Morrissey | Entry berisi private key/passphrase `age`. |
| Cadangan | Flashdisk fisik milik Ferry Morrissey (dicabut/di luar mesin server saat tidak dipakai) | Pemegang cadangan: Ferry Morrissey | Nama pemegang dan lokasi offline sudah disetujui Owner pada 5 Des 2026. Jangan mengarang identitas lain. |
| Recipient publik | `age1qyms6vtfh8vzd2ffpk73asrkep5vyfz6tp3mekjly6z6n5k8k93s0ca309` (disimpan di config deploy) | Owner / operator teknis | Recipient bukan secret, tetapi tetap jangan ditempel di log publik. |

- **Catatan approval Owner:** nama pemegang cadangan dan lokasi offline sudah diisi dan disetujui Owner pada 5 Des 2026 (Ferry Morrissey; flashdisk fisik milik Ferry Morrissey). Jangan mengubah identitas/lokasi tanpa approval Owner baru.
- Simpan catatan versi kunci (recipient mana yang aktif, kapan dibuat, kapan dirotasi) di password manager Owner, bukan di repo.

## 3. Prosedur emergency decrypt

Gunakan hanya saat restore/drill. Prinsip: **plaintext tidak pernah ditaruh di direktori backup final, cloud, flashdisk, maupun target symlink.**

1. Pastikan insiden/service state dicatat. Untuk promosi produksi, ikuti §8 `BACKUP-PLAN.md` (`--promote` wajib `--yes` **dan** `--service-stopped`).
2. Siapkan direktori **temporer** di luar direktori backup final, mis. `/home/ferrymorrisey/pos-backups/restore-tmp/` atau `/tmp/pos-restore-<id>/`, dengan `umask 077`.
3. Ambil ciphertext yang akan dipulihkan: `latest.db.gz.age`, artefak `pos-YYYYMMDD-HHMMSS.db.gz.age`, atau `previous/pre-restore-*.db.gz.age` untuk rollback. Semuanya ciphertext.
4. Verifikasi sidecar `.sha256` (format `<hash>  <basename>`) dan `ciphertextSha256` di manifest sebelum dekripsi.
5. Ambil identity dari password manager ke file sementara berizin `0600`, lalu set `BACKUP_AGE_IDENTITY_FILE=<path file>`; jangan menulis kunci ke repo atau `.env`, dan hapus file setelah selesai.
6. Dekripsi ke direktori temporer:

```bash
set -euo pipefail
umask 077
mkdir -p /home/ferrymorrisey/pos-backups/restore-tmp
cd /home/ferrymorrisey/pos-backups/restore-tmp
ARCHIVE="pos-YYYYMMDD-HHMMSS.db.gz.age"
export BACKUP_AGE_IDENTITY_FILE=/secure/path/age.key   # path file 0600, ditulis sementara dari password manager Bitwarden milik Ferry Morrissey
<perintah-pengambilan-dari-password-manager> > "$BACKUP_AGE_IDENTITY_FILE"
chmod 600 "$BACKUP_AGE_IDENTITY_FILE"
trap 'rm -f "$BACKUP_AGE_IDENTITY_FILE"' EXIT

sha256sum -c "$ARCHIVE.sha256"
age -d -i "$BACKUP_AGE_IDENTITY_FILE" -o "${ARCHIVE%.age}" "$ARCHIVE"
gzip -t "${ARCHIVE%.age}"
gunzip -c "${ARCHIVE%.age}" > restore.db
sqlite3 restore.db "PRAGMA integrity_check;"
```

7. Verifikasi `plaintextSha256`, `rowCounts`, dan schema sebelum dipakai; bandingkan dengan manifest (lihat `BACKUP-PLAN.md` §8).
8. Setelah selesai, hapus plaintext temporer (`restore.db`, `*.db.gz`) dari direktori restore. Jangan memindahkan `.db`/`.gz` ke `hourly/`, `daily/`, `weekly/`, `monthly/`, `previous/`, cloud, flashdisk, atau target symlink.
9. Catat waktu, snapshot, hash, siapa yang menangani, dan hasilnya di log operasional. Jika dekripsi gagal, jangan hapus ciphertext; tandai sebagai bad dan eskalasi.

## 4. Rotasi recipient / key

Lakukan rotasi bila kunci diduga bocor, pemegang berubah, atau sebagai kebijakan berkala yang disetujui Owner. **Jangan menghapus kunci lama sebelum arsip baru terverifikasi.**

1. **Generate key baru** (di host/password manager Owner, bukan di repo):

```bash
age-keygen -o /secure/path/backup-new.key   # ganti path aman di luar repo
# catat public recipient age1... dari output ke password manager Owner
```

2. **Update recipient** di konfigurasi backup/secret store Owner. Pastikan proses backup memakai recipient baru; identity lama masih tersedia untuk dekripsi sementara.
3. **Re-encrypt arsip** yang perlu tetap dipulihkan: dekripsi ciphertext lama ke direktori temporer, lalu enkripsi ulang dengan recipient baru, buat sidecar `.sha256` baru, dan publish sebagai ciphertext `.db.gz.age` baru. Jangan pernah meninggalkan `.db`/`.gz` di direktori backup final.
4. **Verifikasi semua manifest**: untuk tiap arsip hasil rotasi, cek sidecar (`sha256sum -c`), `ciphertextSha256`, `plaintextSha256` saat dekripsi uji, `integrityCheck`, dan `rowCounts`. Gunakan `BACKUP_AGE_IDENTITY_FILE` dengan file 0600 sementara sesuai §3 untuk dekripsi uji. Pastikan symlink `latest.db.gz.age` / `previous.db.gz.age` tetap menunjuk ciphertext yang valid.
5. **Revoke/replace old key** di password manager Owner dan pada pemegang cadangan hanya setelah langkah 4 lolos untuk seluruh arsip. Perbarui juga catatan pemegang, lokasi, dan entry password manager di §2.
6. **Uji akses** setelah rotasi: lakukan restore drill ke DB temporer dengan key baru (lihat §3 dan `BACKUP-PLAN.md` §8). Pastikan emergency decrypt dari salinan cadangan juga berhasil.
7. Catat tanggal rotasi, recipient lama/baru, arsip yang dienkripsi ulang, dan hasil verifikasi. Jangan klaim rotasi selesai sebelum uji akses cadangan lolos.

> Selama rotasi berjalan, simpan kedua identity secara terpisah di password manager Owner. Jangan pernah menyimpan salah satunya di `.env` atau repo.

## 5. Uji akses bulanan & pencatatan pemegang

- **Bulanan**: uji akses ke entry password manager Owner **dan** ke salinan cadangan di flashdisk fisik milik Ferry Morrissey. Uji meliputi: tulis identity sementara 0600 dan set `BACKUP_AGE_IDENTITY_FILE` → `sha256sum -c` → `age -d -i "$BACKUP_AGE_IDENTITY_FILE"` ke direktori temporer → `gzip -t` → `PRAGMA integrity_check` → hapus plaintext temporer **dan** file identity.
- Catat dalam log operasional:
  - tanggal uji;
  - siapa yang menguji (Ferry Morrissey);
  - salinan yang diuji (utama/cadangan);
  - hasil (lolos/gagal) dan tindak lanjut bila gagal;
  - daftar pemegang kunci saat ini: Owner Ferry Morrissey, cadangan Ferry Morrissey.
- Jika uji cadangan gagal, itu insiden: perbaiki akses sebelum menganggap 3-2-1 terpenuhi.
- Uji akses adalah pendamping restore drill bulanan di `BACKUP-PLAN.md`; keduanya tercatat terpisah.

## 6. Persetujuan Owner yang masih diperlukan

| Item | Status | Keterangan |
|---|---|---|
| Nama/identitas pemegang cadangan | **Terisi — Ferry Morrissey (5 Des 2026)** | Disetujui Owner; jangan mengarang nama lain. |
| Lokasi offline salinan cadangan | **Terisi — flashdisk fisik milik Ferry Morrissey (5 Des 2026)** | Dicabut/di luar mesin server saat tidak dipakai; jangan mengarang lokasi lain. |
| Nama entry password manager utama | **Terisi — Bitwarden milik Ferry Morrissey (5 Des 2026)** | Entry milik Ferry Morrissey; isi/private key tidak boleh dicatat di dokumen/repo. |
| Path file identity sementara | **Terisi & sudah dites** — prosedur file 0600 sementara dipakai saat `verify`/`restore`/drill | Contoh `/secure/path/age.key` untuk `BACKUP_AGE_IDENTITY_FILE`; wajib di luar repo/direktori backup, izin `0600`, ditulis sementara dari password manager lalu dihapus. Jangan catat kunci di dokumen. |
| Recipient aktif saat ini | **Terisi — `age1qyms6vtfh8vzd2ffpk73asrkep5vyfz6tp3mekjly6z6n5k8k93s0ca309` (5 Des 2026)** | Public key, aman di repo; private key tidak pernah dicatat. |
| Pengaktifan cron backup & healthcheck | **Terpasang via crontab user (5 Des 2026)**: `0 8-20 * * *` backup hourly + `30 20 * * *` healthcheck (wrapper di `/home/ferrymorrisey/.local/bin/`) | Jam operasional berjalan; crontab di luar jam operasional (malam) masih menunggu keputusan Owner. Belum ada notifikasi eksternal. Template `deploy/pos-backup.cron` bukan mekanisme aktif. |

> Dokumen ini tidak menyatakan kunci tertentu sudah dibuat atau sudah dirotasi. Identitas pemegang, lokasi salinan, entry password manager, dan recipient sudah dicatat sebagai data Owner pada 5 Des 2026; uji akses kunci (Bitwarden + flashdisk) sudah dites; cron jam operasional sudah terpasang via crontab user. Crontab di luar jam operasional dan notifikasi eksternal masih menunggu keputusan Owner.
