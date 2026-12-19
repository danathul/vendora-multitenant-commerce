# shellcheck shell=bash
# Settings shared by the backup scripts (all optional, as environment variables):
#   BACKUP_CNF   MySQL option file with the backup login  (~/.vendora-backup.cnf, see create-user.sh)
#   BACKUP_DIR   where backups go                         (~/vendora-backups)
#   BACKUP_DB    database to back up                      (shopdb)
#   KEEP_DAYS    delete full backups older than this      (7; the KEEP_COPIES newest are always kept)
#   KEEP_COPIES  newest full backups never deleted        (2)
#   MIN_FREE_GB  disk space a backup must leave free      (3)
#   OFFSITE_DIR  a second disk / mounted share to copy to (empty = no copy)
BACKUP_CNF="${BACKUP_CNF:-$HOME/.vendora-backup.cnf}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/vendora-backups}"
BACKUP_DB="${BACKUP_DB:-shopdb}"
KEEP_DAYS="${KEEP_DAYS:-7}"
KEEP_COPIES="${KEEP_COPIES:-2}"
MIN_FREE_GB="${MIN_FREE_GB:-3}"
OFFSITE_DIR="${OFFSITE_DIR:-}"
FULL_DIR="${BACKUP_DIR:?}/full"
BINLOG_DIR="${BACKUP_DIR:?}/binlog"
umask 077 # dumps contain customer data and password hashes

log() { echo "$(date '+%F %T') $*"; }
die() { log "ERROR $*" >&2; exit 1; }

[[ "$BACKUP_DB" =~ ^[A-Za-z0-9_]+$ ]] || die "BACKUP_DB: letters, digits and _ only"
[[ "$KEEP_DAYS" =~ ^[0-9]+$ ]] || die "KEEP_DAYS must be a number"
[[ "$KEEP_COPIES" =~ ^[1-9][0-9]*$ ]] || die "KEEP_COPIES must be 1 or more"
[[ "$MIN_FREE_GB" =~ ^[0-9]+$ ]] || die "MIN_FREE_GB must be a number"

need_source() {
  [ -f "$BACKUP_CNF" ] || die "no $BACKUP_CNF: run ops/backup/create-user.sh first"
  mkdir -p "$FULL_DIR" "$BINLOG_DIR/.part"
}
src() { mysql --defaults-extra-file="$BACKUP_CNF" -N "$@"; }

# One backup job of each kind at a time (cron may start the next before this one ends).
only_one() {
  exec 9> "$BACKUP_DIR/.$1.lock"
  flock -n 9 || die "another $1 job is still running"
}

# A full disk stops MySQL itself, so check before writing: need_space DIRECTORY BYTES WHAT
need_space() {
  local free; free="$(df --output=avail -B1 "$1" | tail -1)"
  (( free >= $2 + MIN_FREE_GB * 1024 ** 3 )) ||
    die "$3 needs about $(( $2 / 1024 ** 2 )) MB and must leave $MIN_FREE_GB GB free, but only $(( free / 1024 ** 2 )) MB are free"
}

fulls() { find "$FULL_DIR" -maxdepth 1 -name "$BACKUP_DB-*.sql.gz" 2>/dev/null | sort; }
latest_full() { fulls | tail -1; }
archived() { find "$BINLOG_DIR" -maxdepth 1 -type f -name '*.[0-9]*' -printf '%f\n' 2>/dev/null | sort; }

# Copy to the second place, if there is one. Never deletes anything there.
offsite() {
  [ -z "$OFFSITE_DIR" ] && return 0
  mkdir -p "$OFFSITE_DIR/$1" && cp -p "${@:2}" "$OFFSITE_DIR/$1/" || die "off-site copy failed"
}
