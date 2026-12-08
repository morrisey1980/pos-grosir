#!/usr/bin/env bash
# Reset DB demo ke kondisi seed (dijadwalkan 03:00 WIB / 20:00 UTC).
# JALANKAN DI SERVER (butuh akses docker). Data demo akan DIHAPUS.
set -euo pipefail
cd "$(dirname "$0")/.."
COMPOSE="docker-compose.demo.yml"

# Muat env server (mode 600) agar guard memakai nilai nyata.
if [ -f .env.production ]; then set -a; . ./.env.production; set +a; fi

# Guard: jangan pernah reset bila target bukan DB demo.
if [ "${DATABASE_URL:-}" != "file:/data/pos.db" ]; then
  echo "[reset] ABORT: DATABASE_URL tidak terduga (${DATABASE_URL:-kosong}); bukan DB demo." >&2
  exit 1
fi
if [ -z "${SEED_OWNER_PASSWORD:-}" ]; then
  echo "[reset] ABORT: SEED_OWNER_PASSWORD kosong." >&2
  exit 1
fi

echo "[reset] $(date -u +%FT%TZ) mulai"
# Hentikan app agar tidak ada koneksi SQLite saat skema di-drop.
docker compose -f "$COMPOSE" stop app >/dev/null
docker compose -f "$COMPOSE" --profile init run --rm -T init \
  sh -c 'npx prisma db push --force-reset && npm run seed \
    && node -e "const{PrismaClient}=require(\"@prisma/client\");(async()=>{const p=new PrismaClient();await p.user.updateMany({data:{mustChangePassword:false}});await p.\$disconnect()})()" \
    && chown -R 1001:1001 /data'
docker compose -f "$COMPOSE" up -d app >/dev/null
echo "[reset] $(date -u +%FT%TZ) selesai"
