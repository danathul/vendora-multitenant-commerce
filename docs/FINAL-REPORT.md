# Vendora: final report

Advanced Database Systems (DB-102, 10636415), Fall 2026. **Group 3:** Maiar Obeid, Sondos Alqutob, Dana Thultheen.

The linked pages hold the method, the numbers and the raw outputs. The same text is in [DB102-Final-3-Vendora.pdf](DB102-Final-3-Vendora.pdf). The version of 21 December 2026 is in the Git history (commit 163889e).

## 1. Marketplace overview

A multi-tenant marketplace where independent merchants share one platform. The full-scale dataset contains 200 stores, 6 million orders and approximately 44 million events.

### The product

| Who | Can |
| --- | --- |
| Visitor | Browse, search, filter by category, store and price, sort, fill a bag (kept after signing in) |
| Customer | Check out from several stores at once, see and cancel orders, keep a profile and addresses |
| Merchant | Register a store, edit its profile, add and edit products, ship and deliver orders, see sales by period and status |
| Administrator | Approve and suspend stores, block users, manage categories, watch the Operations page |

React, Node.js/Express, Prisma, MySQL 8; Redis holds sessions and bags; Elasticsearch serves search and request logs, and MySQL's FULLTEXT index takes over search when it is down.

#### Full-scale API measurements | 21 December 2026

Local Express and Redis connected to shopdb_full over SSH. Median of three sequential HTTP requests per read, including network time and excluding browser rendering. Search used MySQL FULLTEXT.

Products 525 ms, store 1 and store 150 (24 products each) 337 and 295 ms, search 422 ms, customer orders 610 ms. Merchant dashboard 975 ms, 30-day sales 997 ms, yearly sales 1,371 ms, admin stores 382 ms and Operations 489 ms.

Checkout on shopdb_full (store 1, product 2543) took 4,881 ms originally and 3,438 ms after removing repeated reads. With fewer SQL calls and Express and Redis on the MySQL VM, the laptop measured 195.3 ms over SSH, under 1 s. Orders 6000003, 6000004 and 6000005 were cancelled. Stock returned to 95 each time. See results/shared-api-{full,optimized,colocated}.json.

#### Checkout optimization | Local MySQL copy

Reusing saved rows removed eight reads after commit and added one item read inside the transaction. The single-store trace fell from 28 to 21 statements, then 18 with batched links and fewer lookups (checkout-local-v2.json). Replay and cancellation checks passed.

With 35 ms added per database response chunk, median checkout fell from 1,393 to 992 ms (28.8%, five per version). Direct runs varied from 94 to 774 ms in the first comparison and 69 to 62 ms in a balanced repeat (ten per version each). See results/checkout-local.json.

## 2. Database design and evidence

### Schema (T03)

One shared schema with `tenant_id` on every row of a merchant, checked in one place in the API. The kit's 8 tables keep their columns; Vendora adds 9 `app_*` tables. The 20 newest orders of store 1 read 45,711 pages (11.8 s) with the kit's indexes on a cold cache, because a store's rows are spread over the whole table. With our index: 42 pages, 9 ms.

### Where each graded item is

| Item | Section | Evidence |
| --- | --- | --- |
| Marketplace flows, end to end | 1, 7 | `integration.test.js`, `features.test.js` |
| Speed at full scale | 1, 3, 7 | [browser-demo.md](results/browser-demo.md) |
| T01, T02 | 3, 4 | [T01-T02-tuning-report.md](T01-T02-tuning-report.md), [Tuning.md](../performance/evidence/Tuning.md) |
| T03 | 2 | [T03-ADR-tenancy.md](T03-ADR-tenancy.md), [T03-design-review.md](T03-design-review.md) |
| T04, T05 | 5 | [T04-transactions.md](T04-transactions.md), [T05-concurrency.md](T05-concurrency.md), [T05-runbook.md](T05-runbook.md) |
| T06, sharding (bonus) | 6 | [T06-partitioning.md](T06-partitioning.md) |
| T07 | 8 | [T07-recovery-plan.md](T07-recovery-plan.md) |
| T08 replication (bonus) | 6 | [T08-replication.md](T08-replication.md) |
| T09 | 9 | [T09-operations.md](T09-operations.md), Admin → Operations |
| Elasticsearch, Kibana (bonus) | 9 | [LOCAL-DEMO.md](LOCAL-DEMO.md) |
| Schema and ERD | 2 | [ERD.md](ERD.md), `sql/`, `prisma/schema.prisma` |

### Where the numbers come from

Compare before and after inside one environment, never between two.

| Environment | Date (2026) | Used for |
| --- | --- | --- |
| **Lab data**: shopdb, 8.8 M events | 12 Dec | First ranking and index trials (Tuning.md) |
| **Local lab**: test server in WSL2, MySQL 8.0.46 | 18 Dec | T01 to T03 and T06 at full scale; T04, T05, T07, T08 and sharding on lab data |
| **Azure**: the team's shared server, MySQL 8.0.46 | 18–21, 31 Dec | Deployment, query replay, API and browser times, backup |
| **Local Docker** and a MySQL copy | 19–21 Dec | Elasticsearch, Kibana, alerts, checkout trace |
| **New video**: local lab | 31 Dec | Section 9, kept apart from all of the above |

## 3. Query performance

### Performance (T01, T02)

We ranked the kit's workload by total time in `performance_schema`, then added indexes one at a time and measured each.

| Kit workload, full dataset, 8 threads, 120 s | Before | After |
| --- | --- | --- |
| Statements per second | 4 | 817 |
| Stopped at the 20 s limit | 33 of 550 | 0 of 102,160 |

### The ten slowest queries (T01)

Average time per run under the same load, local lab. "Rows" are rows examined per run before the indexes; the four queries at 20 s were stopped, so theirs are partial.

| # | Query | Share | Rows | Before (ms) | After (ms) | Root cause |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Events of a session | 30.1% | 21.5 M | 20,002 | 1.5 | No index on session_id |
| 2 | Product view funnel | 16.1% | 21.6 M | 20,003 | 3.2 | No index on product_id |
| 3 | Order by number | 14.7% | 6.0 M | 5,430 | 1.0 | No index on order_number |
| 4 | Events by type, store | 14.1% | 24.3 M | 20,003 | 47.0 | No index on store and time |
| 5 | Abandoned checkouts | 6.0% | 23.3 M | 20,001 | 100.8 | Same, plus a NOT EXISTS lookup |
| 6 | Recent orders, store | 4.9% | 157,764 | 1,533 | 2.8 | Sorts all orders of the store |
| 7 | Dashboard KPIs | 4.6% | 201,754 | 1,769 | 6.5 | Reads all orders of the store |
| 8 | Top products, store | 3.9% | 179,425 | 2,763 | 143.1 | Same, then joins the items |
| 9 | Orders by status | 2.4% | 116,502 | 1,044 | 4.4 | Reads the store, then filters |
| 10 | Platform revenue | 1.5% | 6.0 M | 3,744 | 441.2 | No index on created_at |

**Reading the plans.** EXPLAIN ANALYZE of all ten on Azure is in [T02-azure-plans.json](results/T02-azure-plans.json). Rank 1 is now an index lookup returning 5 rows in 1.69 ms, where the old plan scanned the table. Rank 5 was still slow there: 37.1 s in a single run, because the inner lookup ran 9,424 times. Section 4 shows the rewrite that fixed it.

Still slow: platform revenue adds up about 315,000 orders. The next step would be a daily summary table, not another index.

## 4. Indexing

### Indexes and their price (T02)

Single queries on store 1, the biggest store, local lab at full scale.

| Index | Before → after (ms) | Rows examined | Size |
| --- | --- | --- | --- |
| events (session_id, event_type) | 14,620 → 0.31 | 44.0 M → 10 | 2,306 MB |
| events (store_id, occurred_at, event_type) | 15,386 → 48.1 | 44.0 M → 64,686 | 1,237 MB |
| events (product_id, event_type, session_id) | 17,504 → 105 | 44.0 M → 84,937 | 2,567 MB |
| orders UNIQUE (order_number) | 1,559 → 0.44 | 6.0 M → 1 | 183 MB |
| orders (store_id, created_at, …) | 2,058 → 1.5 | 719,330 → 20 | 196 MB |
| orders (created_at, status, total) | 1,212 → 196 | 6.0 M → 315,196 | 169 MB |
| payments (status, created_at, …) | 1,361 → 14.1 | 6.0 M → 26,912 | 195 MB |

Three more serve orders by city, customers by last name and FULLTEXT product search.

The price: bulk INSERT into `orders` is 59 % slower, into `events` 53 %. We rejected two indexes that did not earn that and removed a redundant one.

**On the team's shared server** the same files ran on `shopdb` and `shopdb_full`: partitions in 5 minutes and indexes in 36 minutes at full scale, with all row counts unchanged. Details: [shared-server.txt](results/shared-server.txt).

### Abandoned checkouts on Azure (T01, T02, T06)

Dana compared two versions of the store 1 query on the same read-only snapshot of `shopdb_full`. The revised query checks for completed orders from 1 September 2026 onward first. Only 600 of 9,424 checkout starts required a second lookup in older partitions. Both versions returned the same 600 event IDs and timestamps. This counts checkout starts, not distinct shoppers.

| MySQL EXPLAIN ANALYZE root time | Four runs after warm-up (ms) | Median (ms) |
| --- | --- | --- |
| Original | 14,827 / 12,137 / 12,285 / 11,836 | 12,211 |
| Month first | 604 / 145 / 588 / 150 | 369 |

Median time fell **96.98%** with unchanged indexes. The runs alternated in ABBA blocks. This measures one query on Azure. The kit throughput figures above and the historical WSL2 plans predate the rewrite. [SQL, timings and plans](results/T02-checkout-replay.json) · [Read-only query](../sql/abandoned_checkouts.sql)

## 5. Transactions and concurrency

### Our transactions and their rules (T04)

Every write transaction runs at REPEATABLE READ and is retried as a whole, at most 5 attempts, only after error 1213 or 1205. Redis, Elasticsearch and the `events` row come after COMMIT.

| Transaction | Must always hold | Protected by |
| --- | --- | --- |
| Checkout | Stock never below 0; all stores of the bag or none; one click, one purchase | Conditional UPDATE on stock; unique request key; order counter read FOR UPDATE |
| Cancel | Only a pending order; stock returns once | UPDATE … WHERE status = 'pending' |
| Order status | pending → shipped → delivered; one payment | Status in the WHERE, then the row count |
| Register merchant | Tenant, store, approval and login together | One transaction, unique e-mail |

### Transactions and concurrency (T04, T05)

| Test | Result |
| --- | --- |
| 320 attempts on the last 100 units | Read-then-write sold 320. Ours sells exactly 100 |
| Merchant saves an old form after 20 sales | Before: the 20 sales were overwritten. Now they stay, or the merchant gets HTTP 409 |
| 8 workers with overlapping products | 1,479 deadlocks before, 0 after locking in product-id order |
| kill -9 under load | 17,769 acknowledged orders, 0 lost, with innodb_flush_log_at_trx_commit = 1 |

### A deadlock reproduced, then removed (T05)

Checkout locks the low product id and then wants the high one; cancel does the opposite. InnoDB rolls one back with error 1213. When both lock the lower id first, the second session only waits ([T05-deadlock.txt](results/T05-deadlock.txt)).

| 8 workers, 8 s, local lab | Commits | Deadlocks | Failed | Commits/s |
| --- | --- | --- | --- | --- |
| Any order, no retry | 329 | 1,479 | 1,479 | 41 |
| Any order + retry | 437 | 774 | 81 | 53 |
| **Fixed order + retry** | 544 | 0 | 0 | 66 |

Retry alone hides deadlocks and still fails some customers. The order removes the cause; the retry stays for the rare rest.

## 6. Partitioning, sharding and replication

### Partitioning and sharding (T06)

`events` is partitioned by month. One month over all stores: 18.4 s → 3.3 s, reading 1 of 35 partitions. Taking a month of 1.08 million rows out of the table: 0.06 s instead of about 36 s. `orders` stays whole, because MySQL does not allow foreign keys on partitioned tables.

**Why this key.** `events` only grows, most questions are about recent days, and old months can leave as a whole. Partitioning by tenant would put 12 % of the rows into store 1's partition. The price is a primary key of (id, occurred_at), and queries without a date cross every partition:

| Query on 44 million events, local lab | Plain | Partitioned | Partitions read |
| --- | --- | --- | --- |
| All stores, last 7 days | 8,579 ms | 590 ms | 11 of 35 |
| All stores, one month | 18,410 ms | 3,341 ms | 1 of 35 |
| Same month, with a function on the date | 23,156 ms | 60,244 ms | 35 of 35 |
| One session, no date | 0.48 ms | 0.78 ms | 35 of 35 |

The partition counts come from EXPLAIN ([T06-shopdb_full.txt](results/T06-shopdb_full.txt)).

#### Sharding (bonus)

A sharding experiment on two servers: placing tenants with a directory gives four equal shards, while ranges of tenant ids put 74 % of the orders on one. A tenant of 3,034 orders moved to another shard in 0.2 s. Count, revenue and checksum were equal after the move, and a platform report added up both shards ([T06-sharding.txt](results/T06-sharding.txt)).

### Replication (T08, bonus)

A primary and a replica: after `kill -9` the replica takes over in 2.4 s, and with semi-synchronous replication none of 4,989 acknowledged orders was missing. A read on the replica right after a COMMIT was always too early (4 ms behind), so a user's own data is read from the primary.

| Shown | Result |
| --- | --- |
| Lag after COMMIT, 200 reads | 4.0 ms median, 10.0 ms longest |
| GTID | gtid_mode = ON with SOURCE_AUTO_POSITION = 1; the test waits on the primary's GTID set before it compares |
| Write on the replica | Refused, error 1290 (super_read_only) |

Both servers ran on one machine, so the lag has no network in it. The saved output does not print the GTID set itself ([T08-replication.txt](results/T08-replication.txt)).

## 7. Azure deployment and verification

### What runs there

The team's shared MySQL 8.0.46 server on an Azure VM (2 vCPU, 3.8 GB memory, 1 GB buffer pool) holds `shopdb` and `shopdb_full`. The partition and index files ran on both.

| shopdb_full | Rows | | Rows |
| --- | --- | --- | --- |
| tenants | 180 | orders | 6,000,000 |
| stores | 200 | order_items | 14,395,922 |
| products | 60,001 | payments | 5,975,940 |
| customers | 1,500,001 | events | 43,999,992 |

Total: **71,932,236 rows**. Counted when the kit's full dataset was loaded in the local lab ([T03-sizes-full.txt](results/T03-sizes-full.txt)). On Azure the counts were recorded as identical before and after partitioning and indexing; the listing itself is not saved.

### Response times in the browser | 21 December 2026

React build, Express and Redis on the MySQL VM, one interactive session over SSH, every response HTTP 200.

| Flow on shopdb_full | Request (ms) | From click (ms) | Target (ms) |
| --- | --- | --- | --- |
| Search | 110 | 140 | 2,000 |
| Store page | 125 | 145 | 1,000 |
| Checkout | 222 | 467 | 1,000 |
| Merchant dashboard, store 1 | 265 | 672 | 2,000 |
| Sales, 30 days / 365 days | 209 / 498 | 250 / 529 | 2,000 |
| Operations page | 93 | 180 | 2,000 |

One session without other load, so no percentile claim. Search used MySQL FULLTEXT: Elasticsearch was down there ([browser-demo.md](results/browser-demo.md)).

### Tenant isolation

The merchant's tenant comes from the server session, never from the request (`owned()` in server.js).

| Attempt | Answer | Where |
| --- | --- | --- |
| Merchant A edits a product of merchant B | HTTP 404 | integration.test.js, passed locally |
| Merchant of store 2 asks for the sales of store 1 | HTTP 404 | features.test.js (output not saved) |
| Another merchant touches an order | Refused | Azure, shopdb: 17 order checks passed |

These ran on the smaller data; no cross-tenant write was tried on `shopdb_full`.

## 8. Backup and recovery

### Backup and recovery (T07)

A full backup every night and the binlog every 5 minutes. A drill restores both into an empty server and checks them: 261 s on the lab data with all indexes (142 s before we added them). Recovering to the moment before a wrong UPDATE took 142 s, also before the indexes. RPO 5 minutes when the disk is lost, provided the copies are on another disk; 0 after a crash.

#### Backup and cron: what is proven

| Claim | Evidence | Where |
| --- | --- | --- |
| Cron backs up both databases | Full backups daily at 02:00, the binlog every 5 minutes, each only if 6 GB stay free | Azure, 31 Dec |
| The backups succeed | The last 10 in backup.log, 27 to 31 December: 5 per database, no error | Azure, 31 Dec |
| Newest backups | shopdb 377 MB in 61 s; shopdb_full 2.2 GB in 238 s; both at binlog.003422:157, each with a SHA-256 file | Azure, 31 Dec |
| First full-size backup | 2.2 GB in 239 s, binlog.000040:743 | Azure, 19 Dec ([log](results/shared-server.txt)) |
| A backup can be restored | Drill PASS, 6 of 6 data checks, 1,201,199 orders | Local lab ([log](results/T07-drill-final.txt)) |

Azure evidence of 31 December: [commands and output](results/T07-azure-backup-2026-12-31.txt), [screenshots](results/T07-azure-backup-2026-12-31.png).

#### A mistake, and the way back

`UPDATE products SET price = 0 WHERE store_id = 2` set 312 products to 0.00 while the shop kept selling. The binlog showed it at binlog.000004:157. We restored to just before that position (129 s for the dump, 7 s of binlog) and copied the 312 prices back. No later order was lost ([T07-pitr.txt](results/T07-pitr.txt)).

### RPO and RTO

RPO is how much data we may lose; RTO is how long until we sell again.

| Failure | RPO | RTO goal | Measured |
| --- | --- | --- | --- |
| MySQL crashes | 0 | Restart time | 0 of 17,769 orders lost |
| Mistake in the data | 0 for everything else | 1 hour | 142 s, lab data, before the indexes |
| Disk or server lost | 5 minutes, only with copies on another disk | 1 hour | 261 s, lab data, final schema |

### What is not solved yet

- **Full-size restore was never run.** shopdb_full has 5 times more rows than the lab data: about 22 minutes at the same speed. This is an estimate and can be slower.
- **No external copy on Azure.** The backups are on the server's own disk. If it is lost, they are lost too, so the 5-minute RPO is not met there for a lost disk. The scripts can copy to another disk (`OFFSITE_DIR`).
- **One full copy of shopdb_full is kept**, so a mistake there can be undone only back to last night.
- **The weekly drill is off on Azure**: 7.4 GB are free (89% used), not enough for a restored copy.

## 9. Operations, search and latest results

### Operations (T09)

`/api/health` for machines, the Operations page for people: 9 checks with a warning and a critical limit, an hour of charts, the most expensive statements, table sizes. Each check has a first step in [T09-operations.md](T09-operations.md).

The local monitor read all nine metrics. A read-only transaction crossed the 30 s warning threshold at a sampled age of 37 s. The next sample after rollback returned to OK. The dashboard recorded a critical disk-read ratio of 37.5% and its recovery. Alerts are in-app and reset on server restart. See results/T09-local.json.

#### Search and observability: Elasticsearch and Kibana (bonus)

Searching for sku42 returned Ceramic mug 42. The Elasticsearch primary query counter rose from 9 to 10. Kibana 8.17.0 Discover showed GET /api/products with HTTP 200 using `vendora-events*` and @timestamp. The local index held 1,006 products. See results/ES-local.json, results/Kibana-local.json and LOCAL-DEMO.md.

The local DDL snapshot in sql/schema-snapshot.sql was loaded into a blank MySQL 8.4 schema. It created 17 tables, 35 event partitions, one procedure and one scheduled event. This is a reconstruction from the project files, not an Azure dump.

### Latest experimental results | 31 December 2026

Sondos repeated experiments for the new video. This is a separate run in the local lab: it does not replace the results of 18 December, and it is not an Azure measurement.

| Experiment, local lab | 18 December | 31 December |
| --- | --- | --- |
| Last 100 units: orders sold, wrong way / ours | 320 / 100 | 320 / 100 |
| 8 workers: deadlocks, before → after | 1,479 → 0 | 1,288 → 0 |
| 8 workers: commits/s, before → after | 41 → 66 | 36 → 56 |
| Point-in-time recovery: products recovered | 312 | 306 |
| Point-in-time recovery: time to repair | 142 s | 250 s |
| Replication lag, median | 4.0 ms | 4.6 ms |
| Semi-synchronous failover | 2.4 s, 0 missing of 4,989 | 2.4 s, 0 missing of 3,906 |
| kill -9: acknowledged / lost | 17,769 / 0 | Not repeated in this run |
| Restore drill | 261 s | Not repeated in this run |
| Moving a tenant to another shard | 0.2 s | Not repeated in this run |

Times differ between the two runs; the conclusions are the same: exactly 100 units sold, no deadlock with a fixed lock order, and no acknowledged order lost in the failover. Source: the video, noted in [video-2026-12-31.txt](results/video-2026-12-31.txt).

## 10. Contributions, limits and evidence

### Team contribution

From the project's Git history; the server role was confirmed by the team.

| Member | Contribution |
| --- | --- |
| **Maiar Obeid** | T03: moved the application to the shared kit schema (API, Prisma schema, app tables, seed, storefront); tenancy decision and design review. Set up and runs the team's Azure server |
| **Sondos Alqutob** | T04, T05, T07: transactions, locking, backup and recovery scripts with their tests; full-scale runs of T01, T02 and T06; sharding and replication experiments; Operations page; management features; ERD; server backup record; video of 31 December |
| **Dana Thultheen** | First version of the platform; T01, T02 and T06 on the lab data; Azure query replay; checkout optimization; Elasticsearch and Kibana; T09 alerts; Performance Lab; DDL snapshot; browser measurements |

### Limits we know

- Index and workload experiments used WSL2. The Azure replay and local Docker checks are separate measurements.
- The full set is backed up every night on the shared server (2.2 GB in 238 s on 31 December), but was never restored: recovery times are from the lab data (1.2 million orders). The weekly drill is off there for lack of space, and the copies are on the server's own disk.
- Cash on delivery only. Pictures are web addresses, not uploads.
- Elasticsearch, Discover and alerts used local data. One checkout per version. Code and placement changed together. The Azure API was temporary.
- The kit's tables allow a row to point at another tenant's parent (single-column foreign keys). The API never writes one.
- Sharding and replication are experiments: the application itself uses one server.

### Evidence guide

All paths are relative to the repository.

| Evidence | Location |
| --- | --- |
| Dataset sizes and API | docs/results/T03-sizes-full.txt and shared-api-full.json |
| Azure plans | docs/results/T02-azure-plans.json and T02-checkout-replay.json |
| Recovery and replication | docs/results/T07-pitr.txt, T07-drill-final.txt and T08-replication.txt |
| Azure backups, new video | docs/results/T07-azure-backup-2026-12-31.txt (and .png), video-2026-12-31.txt |
| Operations and search | docs/LOCAL-DEMO.md and docs/results/T09-local.json |
| Schema | sql/schema-snapshot.sql and docs/ERD.md |
