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

- Responsive storefront: category chips, search, price sorting, saved favourites, product details, paged results (Show more), and prices in each store's own currency.
- Customer and merchant registration (a new merchant becomes a new kit tenant and store), session authentication, merchant approval, and administrative store controls.
- Redis-backed guest carts retained when signing in.
- Multi-store checkout: one purchase is split into store-specific orders.
- Transactional order creation, conditional stock decrements, purchase-price snapshots, and checkout request keys.
- Pending-order cancellation with transactional stock restoration.
- Merchant inventory updates and order transitions: Pending → Shipped → Delivered.
- Elasticsearch catalogue search and HTTP event logging for Kibana.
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
`sql/app_tables.sql` and `npm run seed` again.

For the full dataset, load it with `scripts/load.sh full`, run `sql/app_tables.sql`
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

Vendora adds five `app_*` tables (sql/app_tables.sql) for what the kit has no place for:

| Table | Holds |
| --- | --- |
| `app_users` | logins; a merchant is linked to a kit `tenant_id` |
| `app_store_approvals` | approval of stores registered in the app (kit stores are live) |
| `app_store_order_seq` | next order number per store (`S001-00012345`) |
| `app_checkout_requests` | checkout idempotency key per user |
| `app_checkout_orders` | the kit orders one checkout created (one per store) |

How the app writes the kit's tables:

- **Checkout:** one transaction. Stock is taken with conditional decrements in product-id
  order; each store in the cart gets one `orders` row with its `order_items`, a per-store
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
INTEGRATION=1 node --test integration.test.js
```

The integration test covers multi-store checkout (two kit orders with order numbers),
repeated checkout keys, merchant scoping, rejection of cross-tenant product updates,
and cancellation with stock restoration. It writes real orders into `shopdb`.

T03 measurements: `sql/t03_sizes.sql` and `sql/t03_cold_query.sql`;
results go into docs/T03-design-review.md.

## Current limitations

- Development prototype; not a production-ready service.
- Lists are paged (`?page=` and `?limit=`, at most 100 per page); the React app shows page 1.
- Cash on delivery only; no payment provider or product-image upload.
- Search indexing is best-effort after product updates. A durable outbox and retry worker are not implemented.
- Checkout does not yet retry on deadlock (MySQL error 1213): part of T05.
- Products have no photos in the kit's data: each card shows its category's colour and icon.

## Project layout

```text
src/                  React storefront and styles
public/images/        Local illustrative images and sources
prisma/schema.prisma  The kit's 8 tables + the app_* tables (client only, no db push)
sql/app_tables.sql    Creates the app_* tables (run as root after the kit's load.sh)
sql/t03_*.sql         T03 measurements: sizes, skew, cold queries
docs/                 T03 ADR and design review
server.js             API, authentication, cart, and order logic
seed.js               Demo logins and Elasticsearch product index
integration.test.js   API integration checks
compose.yaml          Redis, Elasticsearch and Kibana (MySQL runs natively)
```
