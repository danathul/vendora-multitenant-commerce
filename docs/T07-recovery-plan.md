# T07: Backup and recovery plan for Vendora

Measured on MySQL 8.0.46 in WSL2, lab dataset (1.2 M orders, 2.5 GB data directory). Raw outputs:
`docs/results/T07-*.txt`. We found no T07 slides, so this follows the kit's `scripts/dump.sh` and the T04
durability slides; check it against the T07 lecture when it is published.

## 1. Goals

| Failure | RPO: data we may lose | RTO: time until we sell again | How |
| --- | --- | --- | --- |
| MySQL crashes (`kill -9`) | 0 | Restart time | `innodb_flush_log_at_trx_commit = 1`, `sync_binlog = 1` |
| Server or disk lost | **5 minutes** | **1 hour** | Last full backup + copied binlogs on a new server |
| Mistake (wrong UPDATE, DROP) | 0 for everything else | **1 hour** | Restore beside the live server to just before the mistake, copy the rows back |

Measured on the lab dataset: **261 s** for a full drill with the final schema (T02 indexes, T06 partitions). Before those it took
142 s, and 142 s from finding a mistake to repaired: a restore also rebuilds every index.
`shopdb_full` has 5 times more rows: at the same speed that is about 22 minutes. This is an estimate, not a
measurement, and it can be slower once the data no longer fits in memory. Run the drill on it before
promising the 1 hour.

The 5-minute RPO after a lost disk is only true when `OFFSITE_DIR` points to **another disk or machine**.

## 2. What we back up

| What | How | When | Kept |
| --- | --- | --- | --- |
| Full `shopdb` | `ops/backup/full.sh`: the kit's `mysqldump --single-transaction` plus the binlog position, a completeness check and a SHA-256 | Every night 02:00 | 7 days, and always the 2 newest |
| Full `shopdb_full` | The same script with `BACKUP_DB=shopdb_full` | Every night, right after `shopdb` | Only the newest, to save disk space |
| Every change since | `ops/backup/binlog.sh`: closes the binlog and copies it | Every 5 minutes | As long as a full backup needs it |
| Proof that it works | `ops/backup/drill.sh`: restores into a throwaway server and checks the data | Sunday 04:00 | `drill-log.csv` |

Both databases share one binlog archive. A binlog is deleted only when **no** full backup of either database
needs it. Before writing, `full.sh` and `drill.sh` check the disk and refuse if less than 3 GB would stay
free (`MIN_FREE_GB`), because a full disk stops MySQL itself.

**On the team's Azure server** (19 December 2026): the backup of `shopdb_full` took **239 s** and is 2.2 GB; its snapshot is at
`binlog.000040:743`. Free disk space was 12 GB before and 11 GB after, including the clean-up of old archive files. Cron runs
both databases, with `MIN_FREE_GB=6`. Two limits there: the copies are on the server's own disk, so they do not
protect against losing that disk, and the weekly drill is off because a restored copy would not leave enough space.
The drills in section 5 ran on our own test server.

With one copy of `shopdb_full`, a mistake there can be undone only back to last night. With more space, set
`KEEP_COPIES=2`. A drill of `shopdb_full` needs room for a whole second copy of the database, so the
weekly drill restores `shopdb`.

Not in the backup: MySQL users (create them again with the kit's `setup.sh` and `create-user.sh`),
Elasticsearch (rebuilt by `npm run seed`), Redis (carts and logins are lost: customers sign in again).

**Take a full backup right after every `load.sh`.** The kit loads with `sql_log_bin = 0`, so the bulk load
is not in the binlog and cannot be replayed.

## 3. Set it up (Ubuntu / WSL)

```bash
mysql -uroot -p < sql/t05_t07_server_settings.sql
ops/backup/create-user.sh 127.0.0.1 3306 -uroot -p    # read-only user, random password in ~/.vendora-backup.cnf
BACKUP_DB=shopdb_full ops/backup/create-user.sh 127.0.0.1 3306 -uroot -p    # same user, second database
ops/backup/full.sh
BACKUP_DB=shopdb_full KEEP_DAYS=0 KEEP_COPIES=1 ops/backup/full.sh
crontab -e                                            # paste ops/backup/crontab.example
```

WSL runs cron only while WSL is open: on a laptop, a closed lid means no backup.

## 4. Recover

**Server lost**

1. Install MySQL on a new machine and write an option file for its administrator, for example `~/new.cnf`.
2. `ops/backup/restore.sh ~/new.cnf`
3. Create the users, run the settings file, point `DATABASE_URL` at the new server, run `npm run seed`.
4. Take a new full backup at once: the new server starts a new binlog.

**Mistake in the data**

1. Stop the job or person who made it. Leave the shop running if the damage does not spread.
2. `ops/backup/binlog.sh`, so that the mistake is in the archive.
3. `ops/backup/find-change.sh products`: the biggest changes come first. Copy the position.
4. `ops/backup/restore.sh ~/second.cnf --before binlog.000004:157` on a **second, empty** server.
5. Compare, then copy only the damaged rows back to the live server.

`restore.sh` refuses a target that already has the database, a damaged dump, and a gap in the binlogs.
We tested each of these cases.

## 5. Trials

**Point-in-time recovery** (`ops/pitr_test.py` → `T07-pitr.txt`)

| Step | Result |
| --- | --- |
| Full backup while 4 workers place orders | 377 MB in 29 s; 7,379 orders placed meanwhile, the slowest took 88 ms |
| `UPDATE products SET price = 0 WHERE store_id = 2` | 312 products cost 0.00; the shop keeps selling |
| Find it in the binlog | First line: `binlog.000004:157`, 312 rows |
| Restore to just before it | 129 s for the dump + 7 s of binlog |
| Check | Prices and orders are equal to the moment before the mistake |
| Repair the live server | 312 prices correct, no later order lost |

**Restore drill:** PASS in 142 s before the T02 indexes (`T07-drill.txt`) and in 261 s with the final schema
(`T07-drill-final.txt`), all 6 data checks correct both times.

**Two databases, one archive:** tested on a tiny server with both databases. Each restored from its own full
backup plus the shared binlogs, with no change lost.

**Crash test** (`T07-crash-test.txt`): setting 1 lost 0 orders, 2 lost 0, 0 lost 16.
Details in [T04-transactions.md](T04-transactions.md), section 4.
