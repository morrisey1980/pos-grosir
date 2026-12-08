#!/usr/bin/env bash
# Monitoring tiap 5 menit: container health + endpoint publik.
# Hanya menulis log saat ada masalah (hindari spam).
set -uo pipefail
cd "$(dirname "$0")/.."
LOG="$(pwd)/monitor.log"
TS=$(date -u +%FT%TZ)
STATE=$(docker inspect -f '{{.State.Health.Status}}' pos-grosir-demo-app 2>/dev/null || echo missing)
FAIL=0
[ "$STATE" = "healthy" ] || FAIL=1
curl -fsS -o /dev/null --max-time 10 \
  https://agenticcoder.my.id/demo-vibeumkm-grosir/api/health || FAIL=2

if [ "$FAIL" -ne 0 ]; then
  echo "$TS ALERT state=$STATE public_check=$FAIL" >> "$LOG"
  if [ "$FAIL" -eq 1 ]; then
    docker compose -f docker-compose.demo.yml up -d --force-recreate app >> "$LOG" 2>&1 || true
    sleep 10
    echo "$TS after_restart=$(docker inspect -f '{{.State.Health.Status}}' pos-grosir-demo-app 2>/dev/null || echo missing)" >> "$LOG"
  fi
fi
