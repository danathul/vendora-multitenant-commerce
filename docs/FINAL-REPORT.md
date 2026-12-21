# Vendora: final report

Advanced Database Systems (DB-102, 10636415), Fall 2026. A marketplace where independent merchants share one
platform, on the course kit's dataset: 200 stores, 6 million orders, 44 million events.

**Group 3:** Maiar Obeid, Sondos Alqutob, Dana Thultheen. Use case numbers are those of our Milestone 1
proposal.

This report gives each topic in half a page. The linked pages hold the method, the numbers and the raw outputs.

## 1. Where each graded item is

| Item | Evidence |
| --- | --- |
| Marketplace flows, end to end | Section 2; `integration.test.js`, `features.test.js` |
| Speed at full scale | Sections 3 and 4 |
| T01, T02 | [T01-T02-tuning-report.md](T01-T02-tuning-report.md), [performance/evidence/Tuning.md](../performance/evidence/Tuning.md) |
| T03 | [T03-ADR-tenancy.md](T03-ADR-tenancy.md), [T03-design-review.md](T03-design-review.md) |
| T04, T05 | [T04-transactions.md](T04-transactions.md), [T05-concurrency.md](T05-concurrency.md), [T05-runbook.md](T05-runbook.md) |
| T06 | [T06-partitioning.md](T06-partitioning.md), with a sharding experiment |
| T07 | [T07-recovery-plan.md](T07-recovery-plan.md) |
| T08 (extra) | [T08-replication.md](T08-replication.md) |
| T09 | [T09-operations.md](T09-operations.md), Admin → Operations |
| Schema and ERD | [ERD.md](ERD.md), `sql/`, `prisma/schema.prisma` |

## 2. The product

| Who | Can |
| --- | --- |
| Visitor | Browse, search, filter by category, store and price, sort, fill a bag (kept after signing in) |
| Customer | Check out from several stores at once, see and cancel orders, keep a profile and addresses |
| Merchant | Register a store, edit its profile, add and edit products, ship and deliver orders, see sales by period and status |
| Administrator | Approve and suspend stores, block users, manage categories, watch the Operations page |

React, Node.js/Express, Prisma, MySQL 8; Redis holds sessions and bags; Elasticsearch serves search and request logs, and
MySQL's FULLTEXT index takes over search when it is down.

### Full-scale API measurements | 21 December 2026

Local Express and Redis connected to shopdb_full over SSH. Median of three sequential HTTP requests per read, including network time and excluding browser rendering. Search used MySQL FULLTEXT.

Products 525 ms, store 1 and store 150 (24 products each) 337 and 295 ms, search 422 ms, customer orders 610 ms. Merchant dashboard 975 ms, 30-day sales 997 ms, yearly sales 1,371 ms, admin stores 382 ms and Operations 489 ms.

Checkout on shopdb_full (store 1, product 2543) took 4,881 ms originally and 3,438 ms after removing repeated reads. With fewer SQL calls and Express and Redis on the MySQL VM, the laptop measured 195.3 ms over SSH, under 1 s. Orders 6000003, 6000004 and 6000005 were cancelled. Stock returned to 95 each time. See results/shared-api-{full,optimized,colocated}.json.

### Checkout optimization | Local MySQL copy

Reusing saved rows removed eight reads after commit and added one item read inside the transaction. The single-store trace fell from 28 to 21 statements, then 18 with batched links and fewer lookups (checkout-local-v2.json). Replay and cancellation checks passed.

With 35 ms added per database response chunk, median checkout fell from 1,393 to 992 ms (28.8%, five per version). Direct runs varied from 94 to 774 ms in the first comparison and 69 to 62 ms in a balanced repeat (ten per version each). See results/checkout-local.json.

## 3. Schema (T03)

One shared schema with `tenant_id` on every row of a merchant, checked in one place in the API. The kit's 8 tables keep their
columns; Vendora adds 9 `app_*` tables. The 20 newest orders of store 1 read 45,711 pages (11.8 s) with the kit's indexes
on a cold cache, because a store's rows are spread over the whole table. With our index: 42 pages, 9 ms.

## 4. Performance (T01, T02)

We ranked the kit's workload by total time, then added indexes one at a time and measured each.

| Kit workload, full dataset, 8 threads, 120 s | Before | After |
| --- | --- | --- |
| Statements per second | 4 | 817 |
| Stopped at the 20 s limit | 33 of 550 | 0 of 102,160 |

The price: bulk INSERT into `orders` is 59 % slower, into `events` 53 %. We rejected two indexes that did not earn that and
removed a redundant one.

**On the team's shared server** the same files ran on `shopdb` and `shopdb_full`: partitions in 5 minutes and indexes in 36
minutes at full scale, with all row counts unchanged. Details: `docs/results/shared-server.txt`.

### Abandoned checkouts on Azure (T01, T02, T06)

Dana compared two versions of the store 1 query on the same read-only snapshot of `shopdb_full`.
The revised query checks for completed orders from 1 September 2026 onward first. Only 600 of
9,424 checkout starts required a second lookup in older partitions. Both versions returned
the same 600 event IDs and timestamps. This counts checkout starts, not distinct shoppers.

| MySQL EXPLAIN ANALYZE root time | Four runs after warm-up (ms) | Median (ms) |
| --- | --- | ---: |
| Original | 14,827 / 12,137 / 12,285 / 11,836 | 12,211 |
| Month first | 604 / 145 / 588 / 150 | 369 |

Median time fell **96.98%** with unchanged indexes. The runs alternated in ABBA blocks.
This measures one query on Azure. The kit throughput figures above and the historical WSL2 plans
predate the rewrite. [SQL, timings and plans](results/T02-checkout-replay.json) · [Read-only query](../sql/abandoned_checkouts.sql)

## 5. Transactions and concurrency (T04, T05)

| Test | Result |
| --- | --- |
| 320 attempts on the last 100 units | Read-then-write sold 320. Ours sells exactly 100 |
| Merchant saves an old form after 20 sales | Before: the 20 sales were overwritten. Now they stay, or the merchant gets HTTP 409 |
| 8 workers with overlapping products | 1,479 deadlocks before, 0 after locking in product-id order |
| `kill -9` under load | 17,769 acknowledged orders, 0 lost, with `innodb_flush_log_at_trx_commit = 1` |

## 6. Partitioning and sharding (T06)

`events` is partitioned by month. One month over all stores: 18.4 s → 3.3 s, reading 1 of 35 partitions. Taking a month of 1.08 million
rows out of the table: 0.06 s instead of about 36 s. `orders` stays whole, because MySQL does not allow foreign keys on partitioned tables.

A sharding experiment on two servers: placing tenants with a directory gives four equal shards, while ranges of tenant ids put 74 % of the
orders on one. A tenant of 3,034 orders moved to another shard in 0.2 s.

## 7. Backup and recovery (T07)

A full backup every night and the binlog every 5 minutes. A drill restores both into an empty server and checks them:
261 s on the lab data with all indexes (142 s before we added them). Recovering to the moment before a wrong UPDATE took 142 s, also before the indexes. RPO 5 minutes when the disk is lost, provided the copies
are on another disk; 0 after a crash.

## 8. Replication (T08, extra)

A primary and a replica: after `kill -9` the replica takes over in 2.4 s, and with semi-synchronous replication none of 4,989 acknowledged
orders was missing. A read on the replica right after a COMMIT was always too early (4 ms behind), so a user's own data is read from the primary.

## 9. Operations (T09)

`/api/health` for machines, the Operations page for people: 9 checks with a warning and a critical limit, an hour of
charts, the most expensive statements, table sizes. Each check has a first step in [T09-operations.md](T09-operations.md).

The local monitor read all nine metrics. A read-only transaction crossed the 30 s warning threshold at a sampled age of 37 s. The next sample after rollback returned to OK. The dashboard recorded a critical disk-read ratio of 37.5% and its recovery. Alerts are in-app and reset on server restart. See results/T09-local.json.

### Search and observability

Searching for sku42 returned Ceramic mug 42. The Elasticsearch primary query counter rose from 9 to 10. Kibana 8.17.0 Discover showed GET /api/products with HTTP 200 using vendora-events* and @timestamp. The local index held 1,006 products. See results/ES-local.json, results/Kibana-local.json and LOCAL-DEMO.md.

The local DDL snapshot in sql/schema-snapshot.sql was loaded into a blank MySQL 8.4 schema. It created 17 tables, 35 event partitions, one procedure and one scheduled event. This is a reconstruction from the project files, not an Azure dump.

## 10. Limits we know

- Index and workload experiments used WSL2. The Azure replay and local Docker checks are separate measurements.
- The full set was backed up on the shared server (2.2 GB in 239 s), but never restored: recovery times are from the lab data
  (1.2 million orders). The weekly drill is off there for lack of space, and the copies are on the server's own disk.
- Cash on delivery only. Pictures are web addresses, not uploads.
- Elasticsearch, Discover and alerts used local data. One checkout per version. Code and placement changed together. The Azure API was temporary.
- The kit's tables allow a row to point at another tenant's parent (single-column foreign keys). The API never writes one.
- Sharding and replication are experiments: the application itself uses one server.
