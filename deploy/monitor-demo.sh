#!/usr/bin/env bash
# Monitoring tiap 5 menit: container health + endpoint publik.
# - Log hanya saat ada masalah (hindari spam).
# - Recreate maksimal 1x / 15 menit (backoff, cegah restart loop).
# - Notifikasi eksternal bila ALERT_WEBHOOK_URL di-set (state-change only).
set -uo pipefail
umask 077
cd "$(dirname "$0")/.."
LOG="$(pwd)/monitor.log"
RECREATE_STATE="$(pwd)/.monitor-last-recreate"
ALERT_STATE="$(pwd)/.monitor-last-fail"

if [ -f .env.production ]; then set -a; . ./.env.production; set +a; fi

TS=$(date -u +%FT%TZ)
STATE=$(docker inspect -f '{{.State.Health.Status}}' pos-grosir-demo-app 2>/dev/null || echo missing)
FAIL=0
[ "$STATE" = "healthy" ] || FAIL=1
curl -fsS -o /dev/null --max-time 10 \
  https://agenticcoder.my.id/demo-vibeumkm-grosir/api/health || FAIL=2

if [ "$FAIL" -eq 0 ]; then
  echo 0 > "$ALERT_STATE"
  exit 0
fi

echo "$TS ALERT state=$STATE public_check=$FAIL" >> "$LOG"

if [ "$FAIL" -eq 1 ]; then
  NOW=$(date +%s)
  LAST=$(cat "$RECREATE_STATE" 2>/dev/null || echo 0)
  if [ $((NOW - LAST)) -ge 900 ]; then
    echo "$NOW" > "$RECREATE_STATE"
    docker compose -f docker-compose.demo.yml up -d --force-recreate app >> "$LOG" 2>&1 || true
    sleep 10
    echo "$TS after_restart=$(docker inspect -f '{{.State.Health.Status}}' pos-grosir-demo-app 2>/dev/null || echo missing)" >> "$LOG"
  else
    echo "$TS recreate_skipped=backoff" >> "$LOG"
  fi
fi

# Kirim webhook hanya saat status gagal berubah (0 -> bukan 0).
PREV=$(cat "$ALERT_STATE" 2>/dev/null || echo 0)
if [ "$PREV" = "0" ] && [ -n "${ALERT_WEBHOOK_URL:-}" ]; then
  MSG="[POS Grosir demo] ALERT state=$STATE public_check=$FAIL at $TS"
  curl -fsS --max-time 10 -H 'Content-Type: application/json' \
    -d "{\"text\":\"$MSG\"}" "$ALERT_WEBHOOK_URL" >/dev/null 2>&1 || true
fi
echo "$FAIL" > "$ALERT_STATE"
