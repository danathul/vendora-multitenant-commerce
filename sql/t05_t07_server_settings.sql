-- T04 / T05 / T07: settings for the server that holds real orders. Run once as an administrator:
--   mysql -uroot -p < sql/t05_t07_server_settings.sql
-- Run it AFTER the kit's setup.sh and load.sh: setup.sh sets innodb_flush_log_at_trx_commit = 2 to
-- make the bulk load faster. Running setup.sh again undoes the first line, so run this file again.
-- For Person 2: the first two lines make every COMMIT wait for the disk. Measure before AND after
-- with the same values.

-- T07 durability: a COMMIT that returned OK survives a crash and a power cut
SET PERSIST innodb_flush_log_at_trx_commit = 1;
SET PERSIST sync_binlog                    = 1;
SET PERSIST binlog_expire_logs_seconds     = 604800;   -- 7 days: time to notice that copying stopped

-- T05: every deadlock goes to the error log, not only the last one
SET PERSIST innodb_print_all_deadlocks     = ON;
-- give up after 10 s instead of 50: the API's transactions stop after 30 s
SET PERSIST innodb_lock_wait_timeout       = 10;

-- log_bin itself cannot be changed while the server runs. It is ON by default in MySQL 8.
SELECT @@log_bin AS log_bin_must_be_1, @@binlog_format AS must_be_row,
       @@innodb_flush_log_at_trx_commit AS flush_log, @@sync_binlog AS sync_binlog,
       @@global.innodb_lock_wait_timeout AS lock_wait_timeout,
       @@innodb_print_all_deadlocks AS print_all_deadlocks;
