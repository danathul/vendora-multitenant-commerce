-- T09: a login for the Operations page. It can read the server's counters, not customers or orders.
-- Run once as an administrator:   mysql -uroot -p < sql/t09_monitoring.sql
-- MySQL prints a random password. Put it in .env (the database is the one the app uses):
--   MONITOR_DATABASE_URL="mysql://vendora_monitor:PASSWORD@127.0.0.1:3306/shopdb"
-- Characters such as @ : / % # ? in the password must be URL-encoded.
-- A new password: ALTER USER 'vendora_monitor'@'127.0.0.1' IDENTIFIED BY RANDOM PASSWORD;
CREATE USER 'vendora_monitor'@'127.0.0.1' IDENTIFIED BY RANDOM PASSWORD;
GRANT PROCESS ON *.* TO 'vendora_monitor'@'127.0.0.1';
GRANT SELECT ON performance_schema.* TO 'vendora_monitor'@'127.0.0.1';
-- MySQL shows a table's size only to a login with some right on it. SHOW VIEW is enough and
-- does not allow reading the rows.
GRANT SHOW VIEW ON shopdb.*      TO 'vendora_monitor'@'127.0.0.1';
GRANT SHOW VIEW ON shopdb_full.* TO 'vendora_monitor'@'127.0.0.1';
