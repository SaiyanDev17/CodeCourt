#!/usr/bin/env bash
# =============================================================================
# CodeCourt rescue — export everything irreplaceable from the DYING AWS account
# =============================================================================
# Run this (Git Bash on Windows, or bash anywhere) BEFORE the old account loses
# access. It writes ONLY under ./rescued/ (git-ignored). It never prints secrets.
#
# Prerequisite: working AWS credentials for the OLD account.
#   The keys previously saved on this machine are dead (InvalidClientTokenId).
#   Options:
#   (a) Old-account console -> IAM -> Users -> your user -> Security credentials
#       -> Create access key -> `aws configure --profile old` with the pair.
#   (b) No key creation possible? Use the console's CloudShell:
#       aws s3 sync s3://codecourt-test-cases-bucket ./test-cases
#       then download the folder zip from CloudShell and merge into rescued/.
#
# Usage:
#   AWS_PROFILE=old bash scripts/rescue.sh [bucket-name]
#   (default bucket: codecourt-test-cases-bucket, region us-east-1)
# =============================================================================
set -euo pipefail

BUCKET="${1:-${OLD_S3_BUCKET:-codecourt-test-cases-bucket}}"
REGION="${AWS_REGION:-us-east-1}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
mkdir -p rescued/test-cases rescued/mongo rescued/local

echo "==> Checking AWS credentials (old account)..."
if ! aws sts get-caller-identity --region "$REGION" >/dev/null 2>&1; then
  echo "ERROR: AWS credentials invalid/missing for profile '${AWS_PROFILE:-default}'." >&2
  echo "Regenerate an access key in the old account console (see header), or use CloudShell." >&2
  exit 1
fi
echo "    OK — credentials work."

echo "==> Exporting hidden test cases: s3://$BUCKET/test-cases/ -> ./rescued/test-cases/"
aws s3 sync "s3://$BUCKET/test-cases/" ./rescued/test-cases/ --region "$REGION"
COUNT=$(find rescued/test-cases -name '*.zip' | wc -l)
echo "    Exported $COUNT hidden-test ZIP(s)."

echo "==> Dumping MongoDB Atlas (via the mongo Docker image; mongodump not required locally)..."
URI=$(grep -E '^MONGODB_URI=' backend/.env 2>/dev/null | cut -d= -f2- || true)
if [ -z "${URI:-}" ]; then
  echo "    WARNING: no MONGODB_URI in backend/.env — skipping dump. Take one from the Atlas console instead." >&2
else
  if command -v cygpath >/dev/null 2>&1; then VOL="$(cygpath -m "$ROOT/rescued/mongo")"; else VOL="$ROOT/rescued/mongo"; fi
  docker run --rm -e MONGO_URI="$URI" -v "$VOL:/backup" mongo:7 \
    mongodump --uri="$MONGO_URI" --out="/backup/dump-$(date +%Y%m%d-%H%M%S)" >/dev/null
  echo "    Dump written to ./rescued/mongo/"
fi

echo "==> Copying local-only files (contents never printed)..."
for f in backend/.env frontend/.env ai-service/.env \
         terraform/terraform.tfstate terraform/terraform.tfstate.backup \
         terraform/terraform.tfvars backend/k8s/secrets.yaml; do
  if [ -f "$f" ]; then cp "$f" "rescued/local/$(echo "$f" | tr '/' '_')"; echo "    copied $f"; fi
done
for k in ~/.ssh/codecourt ~/.ssh/codecourt.pem; do
  [ -f "$k" ] && cp "$k" "rescued/local/$(basename "$k")" && echo "    copied $k"
done

cat <<'NEXT'

==> Rescue export complete: ./rescued/
NEXT STEPS (manual, in the consoles — this script does not touch secrets):
  1. ROTATE every credential that ever touched deploy_ec2.ps1 (it contains
     plaintext Mongo URI + JWT secrets): Atlas DB password, ACCESS_TOKEN_SECRET,
     REFRESH_TOKEN_SECRET, GROQ_API_KEY, old AWS keys. Then scrub the plaintext
     block from deploy_ec2.ps1 and check git history for it.
  2. Keep ./rescued/ backed up OFF this disk. It is git-ignored by design.
  3. Proceed with DEPLOYMENT_REVIVAL.md (new AWS account).
NEXT
