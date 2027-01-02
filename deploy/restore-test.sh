#!/bin/bash
# Proves that the newest backup in S3 can be restored. It goes into a temporary
# database container without a network, which is deleted afterwards; the live
# database is only read, to compare the two.
#
#   sudo deploy/restore-test.sh <bucket>
set -euo pipefail

BUCKET=${1:?usage: restore-test.sh <bucket with the postgres/ backups>}
DEPLOY=${DEPLOY:-$(cd "$(dirname "$0")" && pwd)}
NAME=sentinelauth-restore-test
WORK=$(mktemp -d) # only root can read it: the dump holds personal data

cleanup() {
  docker rm -f -v "$NAME" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

live() {
  docker compose -f "$DEPLOY/docker-compose.prod.yml" --env-file "$DEPLOY/.env" \
    exec -T postgres psql -U sentinel -d sentinelauth -v ON_ERROR_STOP=1 -tAc "$1"
}
restored() {
  docker exec "$NAME" psql -U sentinel -d sentinelauth -v ON_ERROR_STOP=1 -tAc "$1"
}

# Names hold the time, so the last one is the newest.
FILE=$(aws s3 ls "s3://$BUCKET/postgres/" | awk '$4 ~ /\.dump$/ {print $4}' | sort | tail -1)
[ -n "$FILE" ] || { echo "No backup in s3://$BUCKET/postgres/" >&2; exit 1; }
echo "Backup: $FILE"
aws s3 cp "s3://$BUCKET/postgres/$FILE" "$WORK/backup.dump" --only-show-errors

# Nothing can connect to it, so it needs no password.
docker run -d --name "$NAME" --network none --memory 512m \
  -e POSTGRES_USER=sentinel -e POSTGRES_DB=sentinelauth \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:15-alpine >/dev/null
# While it sets itself up it only listens on its socket, and then restarts.
for _ in $(seq 60); do
  docker exec "$NAME" pg_isready -q -h 127.0.0.1 -U sentinel -d sentinelauth && break
  sleep 1
done

START=$(date +%s)
restored "CREATE ROLE app_user" >/dev/null # the dump gives it its rights
docker exec -i "$NAME" pg_restore -U sentinel -d sentinelauth -1 <"$WORK/backup.dump"
echo "Restored without errors in $(($(date +%s) - START)) seconds"

printf '\n%-22s %10s %10s\n' "" "backup" "live now"
for TABLE in tenants users sessions risk_logs recovery_codes; do
  Q="SELECT count(*) FROM $TABLE"
  printf '%-22s %10s %10s\n' "$TABLE" "$(restored "$Q")" "$(live "$Q")"
done
Q="SELECT max(created_at)::timestamp(0) FROM risk_logs"
printf '%-22s %s, live %s\n' "last event" "$(restored "$Q")" "$(live "$Q")"

# The live API opens these with its MASTER_ENCRYPTION_KEY, so the same bytes in
# the backup can be opened with the same deploy/.env. Keys that were rotated
# after the backup differ.
Q="SELECT id || md5(private_key_encrypted) FROM tenants ORDER BY 1"
SAME=$(comm -12 <(restored "$Q" | sort) <(live "$Q" | sort) | grep -c . || true)
echo "Signing keys as on the live server: $SAME of $(restored "SELECT count(*) FROM tenants")"
