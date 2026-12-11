# Deploy Demo POS Grosir — `https://agenticcoder.my.id/demo-vibeumkm-grosir`

Ringkasan langkah deploy image **standalone** Next.js + Prisma/SQLite ke server
yang sudah menjalankan nginx reverse proxy pada network Docker
`koperasi-public`.

Artefak terkait:
- `Dockerfile` (multi-stage; runner non-root uid/gid 1001)
- `.dockerignore`
- `docker-compose.demo.yml` (project `pos-grosir-demo`)
- `.env.production.example` (template, tanpa secret)
- `deploy/nginx-demo-vibeumkm-grosir.conf` (potongan `location`)

> Anggap host tujuan: `/opt/pos-grosir-demo` dan user deploy punya akses
> `docker` (atau sudo). Ganti path/host sesuai kondisi server.

---

## 0. Prasyarat di server

```bash
docker --version && docker compose version
# Network bersama nginx (buat sekali bila belum ada):
docker network inspect koperasi-public >/dev/null 2>&1 \
  || docker network create koperasi-public
```

Container nginx harus terhubung ke `koperasi-public`. Bila belum:

```bash
docker network connect koperasi-public <NGINX_CONTAINER>
```

---

## 1. Kirim source ke server (exclude artefak & secret)

Jalankan **dari root repo** di mesin lokal:

```bash
rsync -az --delete \
  --exclude 'node_modules' \
  --exclude '.next' \
  --exclude '.git' \
  --exclude '.env' \
  --exclude '.env.production' \
  --exclude '.env*.local' \
  --exclude 'data' \
  --exclude 'prisma/*.db*' \
  --exclude 'coverage' \
  --exclude '*.tsbuildinfo' \
  --exclude '*.key' --exclude '*.agekey' --exclude 'rclone.conf' \
  --exclude 'backups' --exclude 'pos-backups' \
  ./ user@server:/opt/pos-grosir-demo/
```

`.env.production.example` ikut terkirim (aman, hanya placeholder).

---

## 2. Buat `.env.production` di server (mode 600)

```bash
cd /opt/pos-grosir-demo
install -m 600 .env.production.example .env.production
# Isi nilai __ganti__ (acak): gunakan `openssl rand -hex 32`
vi .env.production
```

Nilai kunci yang **wajib** benar:

| Variabel | Nilai untuk demo |
|---|---|
| `DATABASE_URL` | `file:/data/pos.db` (absolut ke volume `/data`) |
| `NEXT_PUBLIC_BASE_PATH` | `/demo-vibeumkm-grosir` |
| `APP_ORIGIN` | `https://agenticcoder.my.id` |
| `ALLOWED_ORIGINS` | `https://agenticcoder.my.id` |
| `TRUST_PROXY` | `1` |
| `SESSION_SECRET` / `AUDIT_SECRET` | acak ≥ 32 karakter |
| `SEED_OWNER_PASSWORD` | password owner demo |
| `SEED_DEMO` | `1` |

Verifikasi cepat (jangan tampilkan isi secret ke log publik):

```bash
stat -c '%a %U:%G %n' .env.production   # harapan: 600
mkdir -p data
```

Service `init` men-chown `/data` ke uid 1001 setelah seed, jadi tidak perlu
`chown` manual pada direktori `data/`.

---

## 3. Build image

```bash
cd /opt/pos-grosir-demo
# Build app (runner) sekaligus init (target builder, punya Prisma CLI + tsx):
docker compose -f docker-compose.demo.yml --profile init build
```

`NEXT_PUBLIC_BASE_PATH=/demo-vibeumkm-grosir` di-inline saat build lewat
`build.args`; pastikan nilainya sama dengan URL publik.

---

## 4. Inisialisasi database (push skema + seed) — sekali / saat reset

```bash
docker compose -f docker-compose.demo.yml --profile init run --rm init
```

Perintah di dalam container: `npx prisma db push && npm run seed && chown -R 1001:1001 /data`.
Aman diulang; seed bersifat idempoten (upsert).

---

## 5. Jalankan aplikasi

```bash
docker compose -f docker-compose.demo.yml up -d app
docker compose -f docker-compose.demo.yml ps
docker compose -f docker-compose.demo.yml logs -f app   # Ctrl+C untuk keluar
```

Cek kesehatan dari dalam host:

```bash
docker inspect --format '{{.State.Health.Status}}' pos-grosir-demo-app
# harapan: healthy
```

---

## 6. Tambah location nginx & reload

```bash
# 1) Tempel blok location dari:
#    deploy/nginx-demo-vibeumkm-grosir.conf
#    ke /opt/koperasi/nginx/conf.d/agenticcoder.conf
# 2) Uji & reload:
docker exec <NGINX_CONTAINER> nginx -t
docker exec <NGINX_CONTAINER> nginx -s reload
```

Jangan menambah trailing slash pada `proxy_pass` dan jangan rewrite path —
basePath harus diteruskan utuh.

---

## 6b. Basic Auth untuk demo publik (opsional, disarankan)

Demo publik dengan DB yang bisa ditulis sebaiknya dilindungi lapisan HTTP
Basic Auth. Template ada di `deploy/nginx-basic-auth.conf`.

```bash
mkdir -p /opt/koperasi/nginx/conf.d/auth
HASH=$(openssl passwd -apr1 "$PASSWORD")
printf 'demo:%s\n' "$HASH" > /opt/koperasi/nginx/conf.d/auth/pos-demo.htpasswd
chown 0:101 /opt/koperasi/nginx/conf.d/auth /opt/koperasi/nginx/conf.d/auth/pos-demo.htpasswd
chmod 750 /opt/koperasi/nginx/conf.d/auth
chmod 640 /opt/koperasi/nginx/conf.d/auth/pos-demo.htpasswd
docker exec <NGINX_CONTAINER> nginx -t && docker exec <NGINX_CONTAINER> nginx -s reload
```

Penting: file htpasswd **tidak** diletakkan di web root, dan gid `101` adalah
user `nginx` di image resmi (tanpa izin baca worker → HTTP 500). Endpoint
`/api/health` sengaja `auth_basic off` agar monitoring tetap berjalan.

Pertahanan tambahan yang sudah dipasang: `limit_req_zone ... rate=10r/s`
(`burst=60`, http context) pada location demo untuk membatasi brute force
Basic Auth. Sesuaikan bila perlu.

Untuk menonaktifkan: hapus dua baris `auth_basic*` dari location utama, lalu
`nginx -t` + reload. Kredensial demo disimpan di server pada
`/opt/pos-grosir/credentials.txt` (mode 600), tidak di repo.

## 7. Smoke test

```bash
# Health (harus 200 JSON):
curl -fsS https://agenticcoder.my.id/demo-vibeumkm-grosir/api/health
# => {"ok":true,"status":"ok","maintenance":false}

# Halaman login boleh 200:
curl -sS -o /dev/null -w '%{http_code}\n' \
  https://agenticcoder.my.id/demo-vibeumkm-grosir/login

# Root subpath: Next mengarahkan ke /kasir atau /login (bukan 404):
curl -sSI https://agenticcoder.my.id/demo-vibeumkm-grosir | head -n 5
```

Login demo memakai akun `owner` dengan `SEED_OWNER_PASSWORD` dari
`.env.production`. Pada deployment demo ini `mustChangePassword` dinonaktifkan
untuk akun seed (lihat `deploy/reset-demo.sh`), supaya demo tidak terkunci
setelah pengunjung pertama mengganti password.

Bila Basic Auth diaktifkan (lihat §6b), semua request web—termasuk aset dan
API—memerlukan kredensial HTTP, kecuali `/api/health`.

---

## 8. Update / redeploy

```bash
cd /opt/pos-grosir-demo
rsync ...   # ulangi langkah 1 dari lokal (tanpa menimpa .env.production/data)
docker compose -f docker-compose.demo.yml --profile init build
docker compose -f docker-compose.demo.yml up -d app
```

`db push` hanya perlu dijalankan ulang bila `prisma/schema.prisma` berubah:

```bash
docker compose -f docker-compose.demo.yml --profile init run --rm init
```

---

## 9. Catatan operasional & keamanan

- **Secret** hanya ada di `.env.production` server (mode 600, di luar repo).
  `.env.production.example` sengaja berisi placeholder.
- **Data** tersimpan di bind mount `./data:/data` → `pos.db` (+ `-wal`/`-shm`).
  Backup berkala direktori `data/` (atau gunakan skrip backup repo).
- **Port app tidak dipublish** ke host; hanya `expose: 3000` di network
  `koperasi-public`, diakses nginx sebagai `pos-grosir-demo-app:3000`.
- **Base path** di-inline saat build. Bila mengganti subpath, ubah sekaligus:
  `build.args.NEXT_PUBLIC_BASE_PATH`, `.env.production`, `location` nginx, dan
  `APP_ORIGIN`/`ALLOWED_ORIGINS` bila host berubah.
- **Kamera untuk scan (opsional)**: fitur scan kamera di `/kasir` hanya berjalan di **HTTPS atau localhost**. Demo ini sudah HTTPS, jadi tidak ada konfigurasi server tambahan selain header `Permissions-Policy: camera=(self), microphone=()` yang dikirim aplikasi; pastikan nginx tidak menghapus/menimpa header itu. Izin kamera diminta **per-browser oleh pengguna** dan tidak bisa dipaksakan dari server — pengguna cukup mengizinkan kamera di pengaturan situs.
- **Healthcheck** memakai `node -e fetch(...)` ke
  `/demo-vibeumkm-grosir/api/health` sehingga tidak bergantung pada `wget`.
- **Reset demo**: hapus `data/pos.db*`, lalu jalankan ulang langkah 4.
- **Rollback**: simpan tag image sebelumnya (`docker tag`), atau checkout commit
  lama lalu build ulang.

---

## 10. Troubleshooting singkat

| Gejala | Cek |
|---|---|
| `404` di semua path subpath | `location` nginx salah/strip prefix; pastikan `proxy_pass` tanpa trailing slash |
| Healthcheck `unhealthy` | `docker logs pos-grosir-demo-app`; pastikan build arg `NEXT_PUBLIC_BASE_PATH` benar |
| `CSRF_ORIGIN_MISMATCH` saat login | `APP_ORIGIN`/`ALLOWED_ORIGINS` harus `https://agenticcoder.my.id`; `TRUST_PROXY=1` |
| `SQLITE_READONLY` / gagal tulis DB | jalankan ulang service `init` (men-chown `/data` ke 1001) |
| `PrismaClientInitializationError` | `DATABASE_URL=file:/data/pos.db` dan volume `./data:/data` terpasang |
| nginx 502 | app belum healthy, atau container nginx tidak satu network `koperasi-public` |
| Scan kamera minta HTTPS / tidak muncul | buka lewat `https://agenticcoder.my.id/...` (bukan `http://` atau `IP:port`); pastikan nginx meneruskan header `Permissions-Policy` |
| Izin kamera ditolak / kamera tidak ditemukan | izin bersifat per-browser: izinkan kamera di pengaturan situs lalu tekan **Coba lagi**; bila tetap gagal, tutup aplikasi lain yang memakai kamera. Di iOS/Safari deteksi memakai fallback `@zxing/browser`, bukan `BarcodeDetector` |

---

## 10. Reset otomatis & monitoring

Skrip (ada di repo, disalin ke server):

| Skrip | Fungsi | Jadwal |
|---|---|---|
| `deploy/reset-demo.sh` | `prisma db push --force-reset` + seed + `mustChangePassword=false` + restart app | 03:00 WIB (20:00 UTC) |
| `deploy/monitor-demo.sh` | Cek health container + endpoint publik; auto `force-recreate` bila unhealthy; log hanya saat masalah | tiap 5 menit |

Pemasangan cron (root):

```bash
install -m 644 deploy/cron-pos-demo /etc/cron.d/pos-demo
chmod 755 deploy/reset-demo.sh deploy/monitor-demo.sh
```

Log: `/opt/pos-grosir/monitor.log` (kosong = tidak ada alert). Recreate app
dibatasi 1x/15 menit agar tidak terjadi restart loop. Isi `ALERT_WEBHOOK_URL`
di `.env.production` untuk notifikasi eksternal (dikirim hanya saat status
berubah dari sehat → gagal).

> Server berzona UTC. `0 20 * * *` = 03:00 WIB. Bila TZ server berubah,
> sesuaikan jam cron.

**Peringatan:** reset menghapus seluruh data demo. Jangan arahkan skrip ini ke
database produksi.

---

## 11. Risiko yang diterima (demo ini)

- **App berbagi network Docker `koperasi-public`** dengan container koperasi.
  Container lain di host yang sama dapat memanggil app langsung tanpa Basic
  Auth. Ini diterima karena seluruh container dikelola operator yang sama;
  untuk isolasi penuh, buat network internal khusus app+nginx dan lepaskan app
  dari `koperasi-public`.
- **Kredensial Basic Auth dipakai bersama**; rotasi berkala dan reset harian
  membatasi dampak.
- **IndexedDB** tidak dibersihkan saat logout (outbox offline sengaja
  dipertahankan). Untuk perangkat bersama, bersihkan data situs secara manual.
