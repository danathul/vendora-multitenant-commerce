#!/usr/bin/env bash
# Full backup: one consistent snapshot, taken while the shop keeps selling.
#
#   ops/backup/full.sh
#
# --single-transaction reads an InnoDB snapshot (REPEATABLE READ), so checkouts are not blocked.
# --source-data=2 writes the binlog position of that snapshot into the dump: point-in-time
# recovery starts replaying there. Do not run ALTER / DROP / TRUNCATE TABLE while it runs.
set -euo pipefail
source "$(dirname "$0")/common.sh"
need_source; only_one full

log_bin="$(src -e 'SELECT @@log_bin')" || die "cannot log in with $BACKUP_CNF"
[ "$log_bin" = 1 ] || die "the binary log is off: no point-in-time recovery"
stamp="$(date +%Y%m%d-%H%M%S)"
out="$FULL_DIR/$BACKUP_DB-$stamp.sql.gz"
trap 'rm -f -- "${out:?}.part"' EXIT
start=$(date +%s)
mysqldump --defaults-extra-file="$BACKUP_CNF" --single-transaction --quick --routines --triggers \
  --events --hex-blob --source-data=2 --set-gtid-purged=OFF --databases "$BACKUP_DB" | gzip -1 > "$out.part"

# A dump that stopped half-way still looks like a file: only the last line proves it is complete.
# (gunzip also checks the whole file's CRC here.)
gunzip -c "$out.part" | tail -1 | grep -q '^-- Dump completed' || die "the dump is incomplete"
# grep -m1 closes the pipe early, which makes gunzip fail: that is fine here
position="$(gunzip -c "$out.part" 2>/dev/null | grep -am1 'CHANGE .* TO .*LOG_FILE' || true)"
[[ "$position" =~ LOG_FILE=\'([^\']+)\'.*LOG_POS=([0-9]+) ]] || die "no binlog position in the dump"
echo "${BASH_REMATCH[1]} ${BASH_REMATCH[2]}" > "$out.binlog"
mv "$out.part" "$out"
(cd "$FULL_DIR" && sha256sum "$(basename "$out")" > "$(basename "$out").sha256")
offsite full "$out" "$out.binlog" "$out.sha256"
log "full backup $(basename "$out"): $(du -h "$out" | cut -f1), $(( $(date +%s) - start )) s, binlog $(cat "$out.binlog")"

# Retention: only after a good new backup, and never the 2 newest.
fulls | head -n -2 | while read -r f; do
  if [ -n "$(find "$f" -mtime "+$KEEP_DAYS")" ]; then
    rm -f -- "${f:?}" "${f:?}.sha256" "${f:?}.binlog"
    log "deleted old backup $(basename "$f")"
  fi
done
# Binlogs older than the oldest full backup can never be replayed.
oldest="$(fulls | head -1)"
first="$(cut -d' ' -f1 "$oldest.binlog")"
archived | while read -r f; do
  if [[ "$f" < "$first" ]]; then
    rm -f -- "${BINLOG_DIR:?}/${f:?}"
    log "deleted old binlog $f"
  fi
done
