# T09: Operations and dashboard

We found no T09 slides, so this page covers what running Vendora needs: see the state, know when it is
bad, know what to do.

## 1. Where to look

| Question | Where | Works without |
| --- | --- | --- |
| Is it up? | `GET /api/health`: MySQL, Redis, Elasticsearch. HTTP 503 when the shop cannot sell | Elasticsearch |
| Is it healthy now? | Admin → **Operations**: 9 checks, four charts of the last hour, the most expensive statements, the largest tables | Elasticsearch, Kibana |
| What happened to this request? | Kibana, data view `vendora-events*` on `@timestamp`: method, path, status, user | |
| Why is checkout stuck? | [T05-runbook.md](T05-runbook.md) and `sql/t05_diagnose.sql` | everything but MySQL |
| Can we recover? | `drill-log.csv` in the backup folder, see [T07-recovery-plan.md](T07-recovery-plan.md) | |

`lib/ops.js` takes one sample every 10 seconds and keeps the last hour in memory. The page reads those
samples, so an open dashboard does not load the database more. A restart of the API empties the charts.

**Set it up:** run `sql/t09_monitoring.sql` as an administrator and put the printed password in `.env` as
`MONITOR_DATABASE_URL`. That login reads counters, never customers or orders. Without it the page still works,
but deadlocks, open transactions and the statements table show "unknown".

## 2. The checks

| Check | Warning | Critical | Do this first |
| --- | --- | --- | --- |
| API answer time, p95 | 300 ms | 1,000 ms | Look at "Statements that cost the most time" on the same page |
| API errors per minute | 1 | 5 | Read the API log; `/api/health` |
| Statements running at once | 16 | 32 | `sql/t05_diagnose.sql`: usually a lock queue or a slow report |
| Connections in use | 70 % | 90 % | Find who holds them: `SELECT user, COUNT(*) FROM information_schema.processlist GROUP BY user` |
| Page requests that read the disk | 1 % | 5 % | A new full scan, or the buffer pool is too small for the data |
| Row lock waits per second | 5 | 50 | Runbook, section 2 |
| Deadlocks per minute | 1 | 10 | Runbook, section 3 |
| Slow queries per minute (over `long_query_time`) | 5 | 30 | The statements table, then `EXPLAIN ANALYZE` |
| Oldest open transaction | 30 s | 120 s | The API stops its own after 30 s, so this is a person or a report: part 2 of `sql/t05_diagnose.sql` |

The limits are our starting values for a laptop. Change them in `CHECKS` in `lib/ops.js` after a week of real use.

## 3. Routine

| When | What |
| --- | --- |
| Every day | Operations page: no check in red. The backup log has last night's full backup |
| Every week | `drill-log.csv` says PASS. Look through the most expensive statements for a new one |
| Every month | A new partition for `events` exists (`app_events_monthly` adds it): the last query of `sql/t06_partition_events.sql`. Unused indexes: `python fullscale/audit.py` |
| After the kit's `load.sh` | `sql/app_tables.sql`, `sql/t06_partition_events.sql`, `sql/t02_indexes.sql`, `npm run seed`, then a full backup |
| After the kit's `setup.sh` | `sql/t05_t07_server_settings.sql` |

## 4. Tests

`ops.test.js` checks the calculation of the rates and the limits. `features.test.js` checks that only an
administrator can open the page.
