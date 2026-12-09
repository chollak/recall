#!/bin/sh
# Runs inside the `backup` service: one compressed dump per day, the last 14 kept.
# Starts with a dump right away, so every deploy also leaves a fresh copy.
set -eu
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
while true; do
  file="/backups/recall-$(date -u +%F).dump"
  if pg_dump -Fc -h postgres -U recall -d recall >"$file.tmp"; then
    mv "$file.tmp" "$file"
    echo "backup: wrote $(basename "$file") ($(du -h "$file" | cut -f1))"
  else
    rm -f "$file.tmp"
    echo "backup: pg_dump failed" >&2
  fi
  find /backups -name 'recall-*.dump' -mtime +"$KEEP_DAYS" -delete
  sleep 86400
done
