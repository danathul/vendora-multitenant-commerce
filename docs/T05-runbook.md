# Runbook: checkout hangs or fails because of locks

**Signs:** checkouts take seconds · HTTP 503 "The store is busy" · `Retry n/4 of checkout` in the API log ·
errors 1205 (waited too long) or 1213 (deadlock).

## 1. Look (1 minute, read-only)

```bash
mysql -uroot -p --table < sql/t05_diagnose.sql
```

| Part | Source | Question it answers |
| --- | --- | --- |
| 1 | `sys.innodb_lock_waits` | Who waits, who blocks, on which table and index? |
| 2 | `information_schema.innodb_trx` | Which transaction has been open longest, how many rows does it hold? |
| 3 | `performance_schema.events_statements_history` | What did the blocker run: which code is it? |
| 4 | `performance_schema.data_locks` | Single rows (`REC_NOT_GAP`), or ranges and whole indexes (`X`)? |
| 5 | Counters | Are deadlocks and timeouts rising? Run it twice, a minute apart |

A real example of the output: `docs/results/T05-diagnose-example.txt`.

## 2. Decide

| You see | Cause | Do now | Fix later |
| --- | --- | --- | --- |
| `blocking_query` is NULL, transaction open for a long time | Someone forgot COMMIT (often a SQL client), or code waits for something inside a transaction | Ask the owner; if nobody answers, `KILL <blocking_pid>` | Move the slow step out of the transaction |
| The blocker runs a long UPDATE or DELETE | Bulk change | Wait if it is almost done. **KILL has to undo it, which can take as long as it ran** | Batches of 1,000 rows, COMMIT after each |
| Many sessions wait for one row of `products` or `app_store_order_seq` | Hot row (flash sale) | Nothing to kill: the queue moves | T05-concurrency.md, section 4 |
| Thousands of locks for a small UPDATE | No index for its WHERE, so it locks every row it reads | Stop that job | Add the index |
| Error 1213 | Two transactions lock in opposite order | Nothing: the API retries | Step 3 |
| Error 1205 | Waited longer than `innodb_lock_wait_timeout` (10 s) | Find the blocker in part 1 | As in its row above |

**Before `KILL`:** write down parts 1 to 3. It rolls back that session's work. Never kill `mysqld` itself.

## 3. Deadlocks: find the two statements

1. The last one: `SHOW ENGINE INNODB STATUS\G` → `LATEST DETECTED DEADLOCK`.
   All of them: the MySQL error log, because `innodb_print_all_deadlocks = ON`.
2. For both transactions write: the statement, the lock it **holds**, the lock it **waits for**.
3. Find the two places in the code and give them the same order:
   **customers (store id) → products (product id) → app_store_order_seq (store id)**.
4. Prove it: `python concurrency/workers.py` must show 0 deadlocks in the last line.

A few deadlocks a day are normal. Act when the counter in part 5 keeps rising.

## 4. Settings (`sql/t05_t07_server_settings.sql`)

| Setting | Value | Why |
| --- | --- | --- |
| `innodb_print_all_deadlocks` | ON | Otherwise only the last deadlock can be seen |
| `innodb_lock_wait_timeout` | 10 s | The default 50 s is longer than the API's 30 s transaction limit |
| `innodb_deadlock_detect` | ON (default) | Without it a deadlock lasts until the lock wait timeout |
