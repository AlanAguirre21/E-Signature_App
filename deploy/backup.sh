#!/usr/bin/env bash
# Nightly backup of the E-Signature Portal (spec §23.4). Run from cron as the esign user:
#   30 1 * * *  /srv/esign/app/deploy/backup.sh >> /srv/esign/logs/backup.log 2>&1
#
# - MongoDB: mongodump --archive --gzip (uses MONGO_BACKUP_URI, a read-only backup user)
# - Files:   rsync incremental snapshots with --link-dest (unchanged files are hard links)
# - Retention: 30 daily + 12 monthly (first snapshot of each month is kept as monthly)
# - Writes DATA_DIR/.last-backup so /admin/status shows the time of the last successful run.
#
# BACKUP_TARGET must be OFF this server (NAS mount or second disk). A backup on the same disk is not a backup.
set -euo pipefail

: "${DATA_DIR:=/srv/esign/data}"
: "${STAGING:=/srv/esign/backups}"
: "${BACKUP_TARGET:?Set BACKUP_TARGET to the off-server backup mount, e.g. /mnt/nas/esign}"
: "${MONGO_BACKUP_URI:?Set MONGO_BACKUP_URI, e.g. mongodb://esign_backup:***@127.0.0.1:27017/esign?authSource=admin}"

STAMP=$(date -u +%Y-%m-%dT%H%M%SZ)
DAY=$(date -u +%Y-%m-%d)
MONTH=$(date -u +%Y-%m)

mkdir -p "$STAGING" "$BACKUP_TARGET/mongo/daily" "$BACKUP_TARGET/mongo/monthly" "$BACKUP_TARGET/files/daily" "$BACKUP_TARGET/files/monthly"

echo "[$STAMP] mongodump"
mongodump --uri="$MONGO_BACKUP_URI" --archive="$STAGING/esign-$DAY.archive.gz" --gzip --quiet
mv "$STAGING/esign-$DAY.archive.gz" "$BACKUP_TARGET/mongo/daily/"

echo "[$STAMP] rsync files"
LAST=$(ls -1d "$BACKUP_TARGET"/files/daily/*/ 2>/dev/null | tail -n 1 || true)
rsync -a --delete --exclude 'tmp/' ${LAST:+--link-dest="$LAST"} "$DATA_DIR/" "$BACKUP_TARGET/files/daily/$DAY/"

# Monthly: keep the first daily of each month.
if [ ! -e "$BACKUP_TARGET/mongo/monthly/esign-$MONTH.archive.gz" ]; then
  cp "$BACKUP_TARGET/mongo/daily/esign-$DAY.archive.gz" "$BACKUP_TARGET/mongo/monthly/esign-$MONTH.archive.gz"
  cp -al "$BACKUP_TARGET/files/daily/$DAY" "$BACKUP_TARGET/files/monthly/$MONTH"
fi

# Retention
ls -1t "$BACKUP_TARGET"/mongo/daily/*.archive.gz | tail -n +31 | xargs -r rm -f
ls -1dt "$BACKUP_TARGET"/files/daily/*/ | tail -n +31 | xargs -r rm -rf
ls -1t "$BACKUP_TARGET"/mongo/monthly/*.archive.gz | tail -n +13 | xargs -r rm -f
ls -1dt "$BACKUP_TARGET"/files/monthly/*/ | tail -n +13 | xargs -r rm -rf

date -u +%Y-%m-%dT%H:%M:%SZ > "$DATA_DIR/.last-backup"
echo "[$STAMP] backup OK"
