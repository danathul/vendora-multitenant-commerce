#!/usr/bin/env bash
# A private, throwaway MySQL server for the performance, concurrency and recovery tests. It has its own data directory, socket and port, runs as your own user (no sudo)
# and never touches the MySQL server that holds your real shopdb.
#
#   ops/lab.sh start [name] [port]     create it if needed, start it (default: main 3316)
#   ops/lab.sh stop [name]             clean shutdown
#   ops/lab.sh kill [name]             kill -9: what a crash looks like
#   ops/lab.sh destroy [name]          stop it and delete its data directory
#   ops/lab.sh load [name] [lab|full]  load the kit's CSVs + Vendora's app tables: lab -> shopdb,
#                                      full -> shopdb_full
#   ops/lab.sh sql [name] [mysql args] a root prompt on it
#
# LAB_HOME (default ~/vendora-lab) holds the data. On Windows run this inside WSL.
set -euo pipefail

cmd="${1:-}"; name="${2:-main}"
LAB_HOME="${LAB_HOME:-$HOME/vendora-lab}"
KIT="${KIT:-$HOME/db102-capstone-kit}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
[[ "$name" =~ ^[a-z0-9-]+$ ]] || { echo "name: lower-case letters, digits and - only" >&2; exit 2; }
dir="$LAB_HOME/$name"
sock="$dir/mysql.sock"
pidfile="$dir/mysqld.pid"

running() { [ -f "$pidfile" ] && kill -0 "$(cat "$pidfile")" 2>/dev/null; }
root() { mysql --no-defaults -uroot -S "$sock" "$@"; }

start() {
  local port="${1:-}"
  if running; then echo "$name is already running (port $(cat "$dir/port"))"; return; fi
  mkdir -p "$dir"
  if [ ! -d "$dir/data/mysql" ]; then
    port="${port:-3316}"; echo "$port" > "$dir/port"
    cat > "$dir/my.cnf" <<EOF
[mysqld]
datadir=$dir/data
socket=$sock
pid-file=$pidfile
log-error=$dir/error.log
port=$port
bind-address=127.0.0.1
mysqlx=OFF
server-id=$port
# the kit's course settings
innodb_buffer_pool_size=1G
innodb_redo_log_capacity=512M
local_infile=ON
max_connections=300
# T07: what recovery needs
log_bin=$dir/data/binlog
binlog_expire_logs_seconds=604800
innodb_flush_log_at_trx_commit=1
sync_binlog=1
# T05: keep every deadlock, do not let a request hang for 50 s
innodb_print_all_deadlocks=ON
innodb_lock_wait_timeout=10
EOF
    mysqld --defaults-file="$dir/my.cnf" --initialize-insecure
  fi
  rm -f "$pidfile"
  nohup mysqld --defaults-file="$dir/my.cnf" >/dev/null 2>&1 9>&- &
  for _ in $(seq 1 600); do
    if root -e "SELECT 1" >/dev/null 2>&1; then echo "$name is up on 127.0.0.1:$(cat "$dir/port")"; return; fi
    sleep 0.1
  done
  echo "$name did not start, see $dir/error.log" >&2; exit 1
}

stop() {
  running || { echo "$name is not running"; return; }
  local pid; pid="$(cat "$pidfile")"
  mysqladmin --no-defaults -uroot -S "$sock" shutdown
  while kill -0 "$pid" 2>/dev/null; do sleep 0.1; done
  echo "$name stopped"
}

case "$cmd" in
  start)   start "${3:-}" ;;
  stop)    stop ;;
  kill)    running || { echo "$name is not running" >&2; exit 1; }
           pid="$(cat "$pidfile")"; kill -9 "$pid"
           while kill -0 "$pid" 2>/dev/null; do sleep 0.05; done
           echo "$name killed (kill -9)" ;;
  destroy) stop; rm -rf -- "${LAB_HOME:?}/${name:?}"; echo "$name deleted" ;;
  load)
    target="${3:-lab}"
    case "$target" in lab) db=shopdb csv=data ;; full) db=shopdb_full csv=data-full ;; *) echo "load: lab or full" >&2; exit 2 ;; esac
    [ -f "$KIT/$csv/orders.csv" ] || { echo "No $KIT/$csv/orders.csv: run the kit's generate.py first" >&2; exit 1; }
    port="$(cat "$dir/port")"
    # the lab server's own accounts (local only); db102 is the kit README's user for Ubuntu
    root -e "CREATE USER IF NOT EXISTS 'db102'@'127.0.0.1' IDENTIFIED BY 'db102';
             GRANT ALL ON *.* TO 'db102'@'127.0.0.1' WITH GRANT OPTION;
             CREATE DATABASE IF NOT EXISTS $db DEFAULT CHARACTER SET utf8mb4 DEFAULT COLLATE utf8mb4_0900_ai_ci;
             CREATE USER IF NOT EXISTS 'app'@'127.0.0.1' IDENTIFIED BY 'app';
             GRANT SELECT, INSERT, UPDATE, DELETE ON $db.* TO 'app'@'127.0.0.1';"
    DB102_USER=db102 DB102_PASSWORD=db102 DB102_PORT="$port" "$KIT/scripts/load.sh" "$target"
    root "$db" < "$REPO/sql/app_tables.sql" ;;
  sql)     shift; [ $# -gt 0 ] && shift; root "$@" ;;
  *)       sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
