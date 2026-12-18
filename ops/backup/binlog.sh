#!/usr/bin/env bash
# Copy the binary log off the server: every change since the last full backup.
#
#   ops/backup/binlog.sh          # from cron, every 5 minutes: that interval is the RPO
#
# FLUSH BINARY LOGS closes the current file, so everything committed until now is in a closed
# file, and closed files never change.
set -euo pipefail
source "$(dirname "$0")/common.sh"
need_source; only_one binlog

src -e "FLUSH BINARY LOGS"
list="$(src -e "SHOW BINARY LOGS")"
mapfile -t files < <(awk '{print $1 " " $2}' <<< "$list")
unset 'files[-1]' # the file being written now
last="$(archived | tail -1)"
first="${files[0]%% *}"
if [ -n "$last" ] && (( 10#${first##*.} > 10#${last##*.} + 1 )); then
  log "WARNING the server already deleted binlogs after $last: take a full backup now" >&2
fi
copied=0
for entry in "${files[@]}"; do
  f="${entry%% *}"; size="${entry##* }"
  [ "$(stat -c %s "$BINLOG_DIR/$f" 2>/dev/null)" = "$size" ] && continue
  mysqlbinlog --defaults-extra-file="$BACKUP_CNF" --read-from-remote-server --raw \
    --result-file="$BINLOG_DIR/.part/" "$f"
  [ "$(stat -c %s "$BINLOG_DIR/.part/$f")" = "$size" ] || die "$f was copied with the wrong size"
  offsite binlog "$BINLOG_DIR/.part/$f" # first: if this fails, the next run tries the file again
  mv "$BINLOG_DIR/.part/$f" "$BINLOG_DIR/$f"
  copied=$((copied + 1))
done
log "binlog: $copied file(s) copied, archive ends at $(archived | tail -1)"
