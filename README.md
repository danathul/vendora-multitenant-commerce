# Vendora
### Multi-Tenant Commerce & Database Systems

A database-focused eCommerce application for independent merchants sharing one platform. Built for Advanced Database Systems on the DB-102 capstone kit's shared schema, with a React storefront, tenant-scoped merchant operations and transactional checkout.

## Architecture

```mermaid
flowchart LR
  Browser[React storefront] --> API[Node.js / Express]
  API --> Prisma[Prisma ORM]
  Prisma --> MySQL[MySQL 8.4]
  API --> Redis[Redis sessions and carts]
  API --> Elastic[Elasticsearch catalogue and logs]
  Kibana[Kibana monitoring] --> Elastic
```

## Features

- Responsive storefront: category chips, search, price range and sorting in the database, saved favourites, product details, paged results (Show more), and prices in each store's own currency.
- Customer and merchant registration (a new merchant becomes a new kit tenant and store), session authentication, merchant approval, and administrative store controls.
- Redis-backed guest carts retained when signing in.
- Multi-store checkout: one purchase is split into store-specific orders.
- Transactional order creation, conditional stock decrements, purchase-price snapshots, and checkout request keys.
- One lock order in every transaction, and a full retry after a deadlock or lock timeout (MySQL errors 1213 and 1205).
- Merchant edits that cannot overwrite sales or another person's change (HTTP 409 instead).
- Backups with point-in-time recovery and an automatic restore drill.
- Pending-order cancellation with transactional stock restoration.
- Merchant inventory updates and order transitions: Pending → Shipped → Delivered.
- Elasticsearch catalogue search (MySQL FULLTEXT when Elasticsearch is down) and HTTP event logging for Kibana.
- Customer profile with saved addresses; the delivery address is kept with the order.
- Store profile (description, logo), product pictures by address, and a sales report by period and status.
- Administration: store approval, blocking users, categories, and an Operations page with live checks.
- `events` (44 M rows) partitioned by month; every added index measured.
- Runs on the kit's dataset: about 200 stores with an intentionally uneven workload.

## Run locally

Prerequisites: MySQL 8.4 running natively with the DB-102 kit loaded (Assignment 1),
Node.js 20+, npm, and Docker Desktop for Redis, Elasticsearch and Kibana.

```bash
# 1. The kit (once): server settings, then the lab data -> shopdb
cd db102-capstone-kit && source .venv/bin/activate
scripts/setup.sh
python3 generator/generate.py && scripts/load.sh
# 2. Vendora's own tables, as root (the kit's 'app' user cannot CREATE)
cd ../vendora
mysql -uroot -p shopdb < sql/app_tables.sql
mysql -uroot -p shopdb < sql/t06_partition_events.sql   # T06
mysql -uroot -p shopdb < sql/t02_indexes.sql         # T02, after the partitions
mysql -uroot -p < sql/t05_t07_server_settings.sql   # durable commits; run again after setup.sh
mysql -uroot -p < sql/t09_monitoring.sql            # optional: login for the Operations page
# 3. The app
cp .env.example .env
npm ci
docker compose up -d          # Redis, Elasticsearch, Kibana
npm run db:generate           # Prisma client only
npm run seed                  # demo logins + Elasticsearch product index
npm run dev
```

Never run `prisma db push` or `prisma migrate` on `shopdb`: the kit owns its 8 tables
and Prisma would try to change them. After the kit's `load.sh` runs again, run
`sql/app_tables.sql`, `sql/t06_partition_events.sql`, `sql/t02_indexes.sql` and `npm run seed` again.
If `app_*` tables from an older version must keep their data, run `sql/app_upgrade.sql` once instead of
`sql/app_tables.sql`.

For the full dataset, load it with `scripts/load.sh full`, run the same three SQL files
against `shopdb_full`, and set `DATABASE_URL` to `.../shopdb_full`.

| Service | Local address |
| --- | --- |
| Storefront | http://localhost:5173 |
| API / production build | http://localhost:3001 |
| MySQL (native) | 127.0.0.1:3306 |
| Redis | localhost:6379 |
| Elasticsearch | http://localhost:9200 |
| Kibana | http://localhost:5601 |

For Kibana, create a `vendora-events*` data view using `@timestamp`.

## Demo accounts

`npm run seed` creates these logins with the development-only password `VendoraDemo2026!`.

| Role | Email | Linked to |
| --- | --- | --- |
| Administrator | admin@vendora.test | |
| Merchant A | merchant@vendora.test | kit tenant of store 1 (the biggest store) |
| Merchant B | merchant2@vendora.test | kit tenant of store 2 |
| Customer | customer@vendora.test | gets a kit `customers` row per store on first purchase |

## Data model

The database is the DB-102 kit's schema (`shopdb`), shared by every team:
`tenants`, `stores`, `products`, `customers`, `orders`, `order_items`, `payments`, `events`.
Shared schema, `tenant_id` on every tenant-scoped row: see docs/T03-ADR-tenancy.md.

The full diagram is in [docs/ERD.md](docs/ERD.md). Vendora adds nine `app_*` tables (sql/app_tables.sql) for what the kit has no place for:

| Table | Holds |
| --- | --- |
| `app_users` | logins; a merchant is linked to a kit `tenant_id` |
| `app_store_approvals` | approval of stores registered in the app (kit stores are live) |
| `app_store_order_seq` | next order number per store (`S001-00012345`) |
| `app_checkout_requests` | checkout idempotency key per user, and the delivery address |
| `app_checkout_orders` | the kit orders one checkout created (one per store) |
| `app_user_addresses` | a customer's saved addresses |
| `app_store_profiles` | description and logo of a store |
| `app_product_images` | picture address of a product |
| `app_categories` | categories that no product uses yet |

How the app writes the kit's tables:

- **Checkout:** one transaction. Stock is taken with conditional decrements in product-id
  order, then the order counters; each store in the cart gets one `orders` row with its `order_items`, a per-store
  order number, `subtotal`, `total` and `item_count`. The buyer gets a `customers` row per
  store (the kit keys customers by `(store_id, email)`).
- **Payments:** cash on delivery; a `payments` row (`cod`, `captured`) is written when the
  merchant marks the order delivered.
- **Events:** product views, cart changes and placed orders go to the kit's `events` table.
  HTTP request logs go to Elasticsearch for Kibana.

The kit's data generator replaces the old `generate-data.js`.

## Validation

```bash
npm run build
npx prisma validate
# With MySQL, the services, seeded logins and the API running:
INTEGRATION=1 node --test integration.test.js features.test.js
```

The integration test covers multi-store checkout (two kit orders with order numbers),
repeated checkout keys, merchant scoping, rejection of cross-tenant product updates,
and cancellation with stock restoration. It writes real orders into `shopdb`.

`features.test.js` covers the other use cases: browsing, profile, sales report, store profile, categories,
blocked users and the Operations page. Set `API` if the server is not on port 3001. `ops.test.js` checks the
monitoring calculations.

`transactions.test.js` checks the retry rule. With `INTEGRATION=1` and `DATABASE_URL` set, it also
provokes a real deadlock and a real lock timeout.

**Performance, concurrency and recovery tests (T01 to T08).** They sell out products, kill the server and restore
backups, so they run on a separate MySQL on port 3316 that `ops/lab.sh` creates inside Ubuntu / WSL.
Your own `shopdb` is not used. Activate the kit's venv first.

```bash
ops/lab.sh start && ops/lab.sh load        # about 2.5 GB; the kit is expected in ~/db102-capstone-kit
python concurrency/anomalies.py            # T04: lost update, write skew, read skew
python concurrency/last_100.py             # T04: 5 ways to sell the last 100 units
python concurrency/deadlock.py             # T05: a deadlock, and the same sessions without one
python concurrency/workers.py              # T05: 8 workers, before and after
python concurrency/hot_rows.py             # T05: hot rows
python ops/crash_test.py                   # T04 + T07: kill -9
python ops/pitr_test.py                    # T07: point-in-time recovery (several minutes)
python ops/replication_test.py             # T08: replica, failover
python ops/sharding_test.py                # T06 extra: two shards
# T01, T02, T03, T06 on the full dataset (first: python3 generator/generate.py --scale 1 in the kit)
ops/lab.sh load main full                  # 8 GB, about 10 minutes
python fullscale/cold_query.py           # T03
python fullscale/workload.py before      # T01: the kit's workload, ranked
python fullscale/indexes.py              # T02: each index, before and after
python fullscale/workload.py after
python fullscale/audit.py                # T02: unused and redundant indexes
python fullscale/write_tax.py            # T02: the cost on INSERT
python fullscale/partitioning.py         # T06
ops/lab.sh destroy                         # deletes the separate server
```

`node concurrency/checkout_http.mjs` tests the real API; start the API on that server first
(`DATABASE_URL` with port 3316, then `npm run seed`). Results: `docs/results/`.

| Topic | Report |
| --- | --- |
| Final report (start here) | docs/FINAL-REPORT.md |
| ERD | docs/ERD.md |
| T01, T02 tuning and indexes | docs/T01-T02-tuning-report.md |
| T03 tenancy and design review | docs/T03-ADR-tenancy.md, docs/T03-design-review.md |
| T04 transactions, levels, durability | docs/T04-transactions.md |
| T05 locks, deadlocks, hot rows | docs/T05-concurrency.md, docs/T05-runbook.md |
| T06 partitioning, sharding experiment | docs/T06-partitioning.md |
| T07 backup, recovery, RPO and RTO | docs/T07-recovery-plan.md |
| T08 replication (extra) | docs/T08-replication.md |
| T09 operations | docs/T09-operations.md |

## Current limitations

- Development prototype; not a production-ready service.
- Lists are paged (`?page=` and `?limit=`, at most 100 per page); outside the storefront the React app shows page 1.
- Cash on delivery only; no payment provider. Pictures are web addresses, not uploads.
- Search indexing is best-effort after product updates. A durable outbox and retry worker are not implemented.
- Backups stay on the same machine unless `OFFSITE_DIR` points to another disk.
- Products have no photos in the kit's data: until a merchant adds one, a card shows its category's colour and icon.
- Local search and Discover were verified separately. See [the demo](docs/LOCAL-DEMO.md) for commands and scope.

## Project layout

```text
src/                  React storefront and styles
public/images/        Local illustrative images and sources
prisma/schema.prisma  The kit's 8 tables + the app_* tables (client only, no db push)
sql/app_tables.sql    Creates the app_* tables (run as root after the kit's load.sh)
sql/t03_*.sql         T03 measurements: sizes, skew, cold queries
sql/t02_*, t06_*, t09_* Indexes, partitioning, monitoring login
sql/app_upgrade.sql   Adds the newer app_* tables without losing data
performance/          T01, T02 and T06 on the shared lab database (Dana): evidence/Tuning.md
fullscale/            T01, T02, T03 and T06 on the full dataset
sql/t05_*.sql         Server settings (T04, T05, T07) and lock diagnosis queries
concurrency/          T04 and T05 tests: anomalies, last 100 units, deadlocks, hot rows
ops/                  Test server, crash test, recovery test, replication test
ops/backup/           Backup, binlog copy, restore, drill, crontab example
lib/transactions.js   Isolation level and retry for every write transaction
lib/management.js     Profile, sales report, store profile, categories, users
lib/ops.js            Health check and Operations page
docs/                 Final report, ERD, one report per topic; raw outputs in docs/results/
server.js             API, authentication, cart, and order logic
seed.js               Demo logins and Elasticsearch product index
integration.test.js   API integration checks
features.test.js      The other use cases
ops.test.js           Monitoring calculations
transactions.test.js  Retry rule checks
compose.yaml          Redis, Elasticsearch and Kibana (MySQL runs natively)
```

## Admin performance lab

Open Admin → Performance Lab. The standard app shows the saved Azure measurements and synthetic benchmarks with no extra service. The dashboard reads the same evidence files as the [final report](docs/FINAL-REPORT.md). Live runs require a disposable local environment and administrator access. They create and cancel demo orders, populate scratch tables and leave local history.

For a fresh Windows Docker Desktop sandbox, use Node, Python 3.11+ with PyMySQL and cryptography, and run npm ci first. From the project root run **performance/start.ps1 -Initialize** once with a fresh danaisolated Docker project. Use **performance/start.ps1** on subsequent starts. Open http://127.0.0.1:3047/ and sign in with the seeded admin account. The lab never needs Azure credentials. Never load the demo fixtures into a shared database. Stop services with docker compose -p danaisolated -f performance/compose.yaml stop.

The Full benchmark uses 100,000 synthetic events and 18,000 initial orders. Mini lab uses a separate synthetic events table. Azure replay shows previously recorded read-only plans. The month-first SQL is in sql/abandoned_checkouts.sql. The instructor kit schema snapshot under performance is from firasshakaa-najah/db102-capstone-kit.
