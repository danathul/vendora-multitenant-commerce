#!/usr/bin/env bash
# Find a bad change in the archived binlogs: prints time, position and size of the biggest
# transactions on one table. Pass the position to restore.sh --before.
#
#   ops/backup/find-change.sh products [BINLOG_FILE ...]      default: every archived file
set -euo pipefail
source "$(dirname "$0")/common.sh"
[ $# -ge 1 ] || { sed -n '2,6p' "$0"; exit 2; }
table="$1"; shift
if [ $# -gt 0 ]; then files=("$@"); else mapfile -t files < <(archived); fi
printf '%-34s %-16s %-9s %s\n' "START (restore.sh --before)" TIME KIND ROWS
for f in "${files[@]}"; do
  mysqlbinlog --base64-output=DECODE-ROWS -v "$BINLOG_DIR/$(basename "$f")" |
    awk -v file="$(basename "$f")" -v want="\`$BACKUP_DB\`.\`$table\`" -v t="$table" '
      function out() { if (n) printf "%-34s %-16s %-9s %d\n", file ":" start, time, kind, n; n = 0 }
      /^# at [0-9]+$/ { at = $3 }
      # each transaction begins with its GTID event: stopping there leaves the whole of it out
      /\tAnonymous_GTID\t|\tGTID\t/ { out(); start = at; time = substr($1, 2) " " $2 }
      /^### (INSERT INTO|UPDATE|DELETE FROM) / && $NF == want { kind = $2; n++ }
      /^(DROP|TRUNCATE|ALTER) / && index($0, t) { kind = $1; n = 1 }
      END { out() }'
done | sort -k5,5nr | awk 'NR <= 15'
