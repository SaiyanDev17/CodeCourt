#!/usr/bin/env bash
# =============================================================================
# CodeCourt weekly backup (run ON the EC2 host via cron)
# =============================================================================
# Dumps Atlas MongoDB + syncs the S3 test-case bucket into ./backups/<stamp>/,
# and optionally mirrors to an off-account bucket when BACKUP_REMOTE_BUCKET is set.
# This is the Phase-6 expiry insurance: with these exports, leaving an AWS
# account is "export -> reprovision -> restore", never archaeology again.
#
# Setup (once, on the host):
#   chmod +x scripts/backup.sh
#   echo '0 3 * * 1 /home/ec2-user/app/scripts/backup.sh >> /home/ec2-user/app/backups.log 2>&1' | crontab -
#   # optional off-account mirror (e.g. a second account / R2): export BACKUP_REMOTE_BUCKET in backend/.env? No —
#   # set it in the host environment where cron runs, or edit BACKUP_REMOTE_BUCKET below.
#
# Requires: docker (for mongodump), aws cli NOT needed if S3 creds come from the
# instance role via the aws cli... aws cli IS required for the S3 sync/mirror.
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
STAMP="$(date +%Y%m%d-%H%M%S)"
DEST="$ROOT/backups/$STAMP"
BACKUP_REMOTE_BUCKET="${BACKUP_REMOTE_BUCKET:-}"
REGION="${AWS_REGION:-us-east-1}"
mkdir -p "$DEST/test-cases"

echo "[backup $STAMP] starting"

# --- Mongo dump (URI read silently from backend/.env, never printed) ---
URI=$(grep -E '^MONGODB_URI=' backend/.env 2>/dev/null | cut -d= -f2- || true)
if [ -n "${URI:-}" ]; then
  docker run --rm -e MONGO_URI="$URI" -v "$DEST:/backup" mongo:7 \
    mongodump --uri="$MONGO_URI" --out="/backup/mongo"
  echo "[backup] mongo dump done"
else
  echo "[backup] WARNING: no MONGODB_URI in backend/.env — dump skipped" >&2
fi

# --- S3 hidden test cases (instance-role credentials on EC2) ---
BUCKET=$(grep -E '^S3_BUCKET_NAME=' backend/.env 2>/dev/null | cut -d= -f2- || true)
if [ -n "${BUCKET:-}" ] && command -v aws >/dev/null 2>&1; then
  aws s3 sync "s3://$BUCKET/test-cases/" "$DEST/test-cases/" --region "$REGION"
  echo "[backup] s3 test-cases sync done (bucket: $BUCKET)"
else
  echo "[backup] WARNING: S3 bucket/aws cli unavailable — test-case sync skipped" >&2
fi

# --- Optional off-account mirror ---
if [ -n "$BACKUP_REMOTE_BUCKET" ] && command -v aws >/dev/null 2>&1; then
  aws s3 sync "$DEST" "s3://$BACKUP_REMOTE_BUCKET/codecourt/$(hostname)/$STAMP" --region "$REGION"
  echo "[backup] mirrored to s3://$BACKUP_REMOTE_BUCKET/codecourt/$(hostname)/$STAMP"
fi

# --- Prune local dumps older than 30 days (off-account mirror is the archive) ---
find "$ROOT/backups" -maxdepth 1 -type d -name '20*' -mtime +30 -exec rm -rf {} + 2>/dev/null || true

echo "[backup $STAMP] complete -> $DEST"
