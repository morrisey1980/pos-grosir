#!/usr/bin/env bash
# Reset DB demo ke kondisi seed (dijadwalkan 03:00 WIB / 20:00 UTC).
# JALANKAN DI SERVER (butuh akses docker). Data demo akan DIHAPUS.
set -euo pipefail
cd "$(dirname "$0")/.."
COMPOSE="docker-compose.demo.yml"
echo "[reset] $(date -u +%FT%TZ) mulai"
docker compose -f "$COMPOSE" --profile init run --rm -T init \
  sh -c 'npx prisma db push --force-reset && npm run seed \
    && node -e "const{PrismaClient}=require(\"@prisma/client\");(async()=>{const p=new PrismaClient();await p.user.updateMany({data:{mustChangePassword:false}});await p.\$disconnect()})()" \
    && chown -R 1001:1001 /data'
docker compose -f "$COMPOSE" restart app >/dev/null
echo "[reset] $(date -u +%FT%TZ) selesai"
