#!/usr/bin/env bash
# Once: create the MySQL user the backups log in as (read and replication rights only), with a
# random password written to ~/.vendora-backup.cnf (readable by you alone).
#
#   ops/backup/create-user.sh HOST PORT [mysql args to log in as an administrator]
#   ops/backup/create-user.sh 127.0.0.1 3306 -uroot -p
#
# Run it again with another BACKUP_DB to let the same user back up that database too:
#   BACKUP_DB=shopdb_full ops/backup/create-user.sh 127.0.0.1 3306 -uroot -p
set -euo pipefail
source "$(dirname "$0")/common.sh"
[ $# -ge 2 ] || { sed -n '2,10p' "$0"; exit 2; }
host="$1" port="$2"; shift 2
rights="SELECT, SHOW VIEW, TRIGGER, EVENT, LOCK TABLES ON \`$BACKUP_DB\`.*"
if [ -e "$BACKUP_CNF" ]; then # the user exists: keep its password, add this database
  for at in localhost 127.0.0.1; do echo "GRANT $rights TO 'vendora_backup'@'$at';"; done | mysql "$@"
  src "$BACKUP_DB" -e "SELECT 1" >/dev/null && log "the backup user can now read $BACKUP_DB"
  exit 0
fi
pass="$(head -c 24 /dev/urandom | base64 | tr -d '/+=')Aa1!"
for at in localhost 127.0.0.1; do cat <<EOF
CREATE USER IF NOT EXISTS 'vendora_backup'@'$at' IDENTIFIED BY '$pass';
ALTER USER 'vendora_backup'@'$at' IDENTIFIED BY '$pass';
GRANT $rights TO 'vendora_backup'@'$at';
GRANT PROCESS, RELOAD, REPLICATION CLIENT, REPLICATION SLAVE ON *.* TO 'vendora_backup'@'$at';
GRANT SHOW_ROUTINE ON *.* TO 'vendora_backup'@'$at';
EOF
done | mysql "$@"
printf '[client]\nuser=vendora_backup\npassword="%s"\nhost=%s\nport=%s\n' "$pass" "$host" "$port" > "$BACKUP_CNF"
src -e "SELECT 1" >/dev/null && log "backup user ready, login saved in $BACKUP_CNF"
