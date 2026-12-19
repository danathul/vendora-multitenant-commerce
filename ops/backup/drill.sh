#!/usr/bin/env bash
# Restore drill: prove that the backups work, and measure the real RTO and RPO.
# Restores the latest full backup + all archived binlogs into a throwaway server, checks the data,
# writes one line to drill-log.csv and deletes the server. The live server is not touched.
#
#   ops/backup/drill.sh [MAX_RTO_SECONDS]        default 3600; exit code 1 = the drill failed
#   BACKUP_DB=shopdb_full ops/backup/drill.sh  needs free space for a whole second copy
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
source "$here/common.sh"
max="${1:-3600}"
mkdir -p "$BACKUP_DIR"; only_one drill
lab="$here/../lab.sh"; name=drill; port="${DRILL_PORT:-3317}"
# The restored copy is as big as the live database. (If the live server is gone, nobody can tell: go on.)
size="$(src -e "SELECT CAST(COALESCE(SUM(data_length + index_length), 0) * 1.2 AS UNSIGNED) FROM information_schema.tables WHERE table_schema = '$BACKUP_DB'" 2>/dev/null || echo 0)"
mkdir -p "${LAB_HOME:-$HOME/vendora-lab}"
need_space "${LAB_HOME:-$HOME/vendora-lab}" "$size" "a restore drill of $BACKUP_DB"
bash "$lab" destroy "$name" >/dev/null
begin=$(date +%s)
bash "$lab" start "$name" "$port"
cnf="$(mktemp)"
trap 'rm -f -- "${cnf:?}"; bash "$lab" destroy "$name" >/dev/null' EXIT
printf '[client]\nuser=root\nsocket=%s\n' "${LAB_HOME:-$HOME/vendora-lab}/$name/mysql.sock" > "$cnf"
at() { mysql --defaults-extra-file="$cnf" -N "$@"; }
# a half-restored server is thrown away after a crash, so it does not need durable commits
at -e "SET GLOBAL innodb_flush_log_at_trx_commit = 0, GLOBAL sync_binlog = 0"
bash "$here/restore.sh" "$cnf"
at -e "SET GLOBAL innodb_flush_log_at_trx_commit = 1, GLOBAL sync_binlog = 1"

problems=0
check() { # name, SQL that must return 0
  local n; n="$(at "$BACKUP_DB" -e "$2")"
  if [ "$n" = 0 ]; then log "  ok    $1"; else log "  WRONG $1: $n"; problems=$((problems + 1)); fi
}
check "all 8 kit tables and 9 app tables exist" "SELECT 17 - COUNT(*) FROM information_schema.tables WHERE table_schema = '$BACKUP_DB' AND table_name IN ('tenants','stores','products','customers','orders','order_items','payments','events','app_users','app_store_approvals','app_store_order_seq','app_checkout_requests','app_checkout_orders','app_user_addresses','app_store_profiles','app_product_images','app_categories')"
check "there are orders" "SELECT COUNT(*) = 0 FROM orders"
check "no negative stock" "SELECT COUNT(*) FROM products WHERE stock_qty < 0"
check "every order belongs to a customer" "SELECT COUNT(*) FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE c.id IS NULL"
check "the last 1000 orders: items add up to the subtotal" "SELECT COUNT(*) FROM (SELECT id, subtotal FROM orders ORDER BY id DESC LIMIT 1000) o WHERE o.subtotal <> (SELECT COALESCE(SUM(line_total), 0) FROM order_items i WHERE i.order_id = o.id)"
check "every app order exists in orders" "SELECT COUNT(*) FROM app_checkout_orders a LEFT JOIN orders o ON o.id = a.order_id WHERE o.id IS NULL"
orders="$(at "$BACKUP_DB" -e "SELECT COUNT(*) FROM orders")"
rto=$(( $(date +%s) - begin ))
# the age of the newest archived binlog = what would be lost if the server disappeared now
newest="$(find "$BINLOG_DIR" -maxdepth 1 -type f -name '*.[0-9]*' -printf '%T@\n' | sort -n | tail -1)"
rpo=$(( begin - ${newest%%.*} )); [ "$rpo" -ge 0 ] || rpo=0
[ "$rto" -le "$max" ] || { log "  WRONG took $rto s, the goal is $max s"; problems=$((problems + 1)); }
result=$([ "$problems" = 0 ] && echo PASS || echo FAIL)
csv="$BACKUP_DIR/drill-log.csv"
[ -f "$csv" ] || echo "date,backup,rto_seconds,data_loss_seconds,orders,result" > "$csv"
echo "$(date '+%F %T'),$(basename "$(latest_full)"),$rto,$rpo,$orders,$result" >> "$csv"
log "drill $result: recovery took $rto s, $orders orders, newest change archived $rpo s before the start"
[ "$result" = PASS ]
