#!/usr/bin/env bash
# Restore the latest full backup into ANOTHER, empty server, then replay the binlog.
#
#   ops/backup/restore.sh TARGET_CNF                                  everything in the archive
#   ops/backup/restore.sh TARGET_CNF --until "2026-12-18 14:05:00"    stop before that time
#   ops/backup/restore.sh TARGET_CNF --before binlog.000007:4512      stop before that position
#   options: --full FILE (default: the latest)
#
# TARGET_CNF is a MySQL option file for an administrator of the target server. --before is exact;
# --until works to the second (this machine's time zone), so use it only when a second is enough.
# Find the position of a mistake with ops/backup/find-change.sh.
set -euo pipefail
source "$(dirname "$0")/common.sh"
[ $# -ge 1 ] && [ -f "$1" ] || { sed -n '2,13p' "$0"; exit 2; }
target="$1"; shift
full="" until="" stop_file="" stop_pos=""
while [ $# -gt 0 ]; do
  [ $# -ge 2 ] || die "$1 needs a value"
  case "$1" in
    --full) full="$2" ;;
    --until) until="$2" ;;
    --before) [[ "$2" =~ ^([^:]+):([0-9]+)$ ]] || die "--before FILE:POSITION"
              stop_file="${BASH_REMATCH[1]}" stop_pos="${BASH_REMATCH[2]}" ;;
    *) die "unknown option $1" ;;
  esac
  shift 2
done
full="${full:-$(latest_full)}"
[ -f "$full" ] || die "no full backup in $FULL_DIR"
to() { mysql --defaults-extra-file="$target" "$@"; }

# Safety: never restore over existing data.
tables="$(to -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '$BACKUP_DB'")"
[ "$tables" = 0 ] || die "the target already has a $BACKUP_DB with $tables tables; use an empty server"
(cd "$(dirname "$full")" && sha256sum --quiet -c "$(basename "$full").sha256") || die "checksum mismatch: $full is damaged"

# The files to replay: from the dump's position, without a gap. Checked before the slow part.
read -r start_file start_pos < "$full.binlog"
replay=() previous="" reached=0
while read -r f; do
  [[ "$f" < "$start_file" ]] && continue
  if [ -z "$previous" ]; then
    [ "$f" = "$start_file" ] || die "binlog $start_file is missing from the archive"
  else
    (( 10#${f##*.} == 10#${previous##*.} + 1 )) || die "gap in the archive between $previous and $f"
  fi
  replay+=("$BINLOG_DIR/$f"); previous="$f"
  if [ "$f" = "$stop_file" ]; then reached=1; break; fi
done < <(archived)
if [ -n "$stop_file" ] && [ "$reached" = 0 ]; then die "$stop_file is not in the archive"; fi
if [ ${#replay[@]} = 0 ] && [ -n "$until" ]; then die "no binlogs in the archive, cannot replay until $until"; fi

start=$(date +%s)
{ echo "SET SESSION sql_log_bin = 0;"; gunzip -c "$full"; } | to --binary-mode
log "restored $(basename "$full") in $(( $(date +%s) - start )) s"
if [ ${#replay[@]} = 0 ]; then
  log "WARNING no binlogs to replay: the data is as old as the full backup"; exit 0
fi

start=$(date +%s)
# One mysqlbinlog and one mysql for all files: a transaction or temporary table may cross files.
mysqlbinlog --disable-log-bin --database="$BACKUP_DB" --start-position="$start_pos" \
  ${until:+--stop-datetime="$until"} ${stop_pos:+--stop-position="$stop_pos"} "${replay[@]}" | to --binary-mode
log "replayed ${#replay[@]} binlog file(s) from $start_file:$start_pos ${until:+until $until }${stop_file:+up to $stop_file:$stop_pos }in $(( $(date +%s) - start )) s"
