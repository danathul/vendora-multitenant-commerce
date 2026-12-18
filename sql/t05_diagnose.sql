-- T05 runbook queries: who blocks whom, right now. They only read.
--   mysql -uroot -p --table < sql/t05_diagnose.sql
-- docs/T05-runbook.md says what to do with each answer.

SELECT '1. Who waits for whom (kill_blocker is the last resort)' AS step;
SELECT wait_age, locked_table, locked_index, waiting_pid, LEFT(waiting_query, 70) AS waiting_query,
       blocking_pid, COALESCE(LEFT(blocking_query, 70), 'NULL: idle in an open transaction') AS blocking_query,
       blocking_trx_age, sql_kill_blocking_connection AS kill_blocker
FROM sys.innodb_lock_waits;

SELECT '2. Open transactions, oldest first' AS step;
SELECT trx_mysql_thread_id AS pid, trx_state, TIMESTAMPDIFF(SECOND, trx_started, NOW()) AS open_s,
       trx_rows_locked, trx_rows_modified, LEFT(trx_query, 70) AS query_now
FROM information_schema.innodb_trx ORDER BY trx_started LIMIT 10;

SELECT '3. The last statements of each blocker: which code is it?' AS step;
SELECT t.processlist_id AS pid, t.processlist_user AS user_, h.event_id, LEFT(h.sql_text, 90) AS statement
FROM performance_schema.data_lock_waits w
JOIN performance_schema.threads t ON t.thread_id = w.blocking_thread_id
JOIN performance_schema.events_statements_history h ON h.thread_id = t.thread_id
GROUP BY t.processlist_id, t.processlist_user, h.event_id, LEFT(h.sql_text, 90)
ORDER BY pid, h.event_id DESC LIMIT 20;

SELECT '4. Locks now, per table (X = row + gap, REC_NOT_GAP = only the row)' AS step;
SELECT object_name, index_name, lock_type, lock_mode, lock_status, COUNT(*) AS locks,
       MIN(lock_data) AS example
FROM performance_schema.data_locks
GROUP BY object_name, index_name, lock_type, lock_mode, lock_status
ORDER BY locks DESC LIMIT 20;

SELECT '5. Totals since the server started' AS step;
SELECT name, count FROM information_schema.innodb_metrics
WHERE name IN ('lock_deadlocks', 'lock_timeouts')
UNION ALL
SELECT variable_name, variable_value FROM performance_schema.global_status
WHERE variable_name IN ('Innodb_row_lock_current_waits', 'Innodb_row_lock_waits', 'Innodb_row_lock_time_avg', 'Innodb_row_lock_time_max');

-- The last deadlock in full:  SHOW ENGINE INNODB STATUS\G   (part LATEST DETECTED DEADLOCK)
