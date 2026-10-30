# Vendora
### Multi-Tenant Commerce & Database Systems

A database-focused eCommerce application for independent merchants sharing one platform. Built for Advanced Database Systems, with a React storefront, store-scoped merchant operations, transactional checkout, and synthetic workload generation.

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

- Responsive pastel storefront with local illustrative photography, search, category filtering, price sorting, saved favourites, and product details.
- Customer and merchant registration, session authentication, merchant approval, and administrative store controls.
- Redis-backed guest carts retained when signing in.
- Multi-store checkout: one purchase is split into store-specific orders.
- Transactional order creation, conditional stock decrements, purchase-price snapshots, and checkout request keys.
- Pending-order cancellation with transactional stock restoration.
- Merchant inventory updates and order transitions: Pending → Shipped → Delivered.
- Elasticsearch catalogue search and HTTP event logging for Kibana.
- Batched, resumable synthetic data generation with an intentionally uneven merchant workload.

## Run locally

Prerequisites: Node.js (tested with 24.13.1), npm, and Docker Desktop with Linux containers running.

```powershell
Copy-Item .env.example .env
npm ci
docker compose up -d
docker compose ps
npm run db:generate
npm run db:push
npm run seed
npm run dev
```

Wait for MySQL to become healthy and Elasticsearch to accept requests before applying the schema and seeding. Use a new local database: `db:push` is a development workflow, not a production migration strategy.

| Service | Local address |
| --- | --- |
| Storefront | http://localhost:5173 |
| API / production build | http://localhost:3001 |
| MySQL | localhost:13306 |
| Redis | localhost:6379 |
| Elasticsearch | http://localhost:9200 |
| Kibana | http://localhost:5601 |

To inspect MySQL records visually, run `npx prisma studio`. For Kibana, create a `vendora-events*` data view using `@timestamp`.

The repository contains source code and seed scripts, not Docker database volumes. Each fresh checkout starts with its own local database.

## Demo accounts

Seeded local accounts use the development-only password `VendoraDemo2026!`.

| Role | Email |
| --- | --- |
| Administrator | admin@vendora.test |
| Merchant A | merchant@vendora.test |
| Merchant B | merchant2@vendora.test |
| Customer | customer@vendora.test |

The Compose credentials and demo password are intentionally reproducible local fixtures. Replace credentials, session secrets, and transport settings before any external deployment. `.env` is excluded from Git.

## Data model

`Store` owns products and store orders. A `Purchase` represents the customer's checkout; `StoreOrder` represents each merchant's portion; `OrderItem` records quantities and purchased prices. `ActivityEvent` holds synthetic workload events separately from live HTTP logs in Elasticsearch.

The current schema is provisional and must be reconciled with the course's shared schema before final submission.

## Synthetic workloads

Small reproducible sample:

```powershell
node generate-data.js --stores=200 --orders=200 --events=1800 --batch=100
```

The generator targets 200 total stores, including existing stores. New benchmark stores remain pending so their products do not overwhelm the public storefront. Stable keys support resuming with the same database and store configuration. Historical synthetic orders do not reduce current stock.

The course targets roughly 50 million orders and events. This example requests 5 million purchases/store orders plus 45 million events:

```powershell
node generate-data.js --stores=200 --orders=5000000 --events=45000000 --batch=1000
```

**This scale has not been generated or benchmarked.** Related purchase and item rows increase the total number of database rows beyond the orders/events target. Validate the final schema and estimate storage and runtime from smaller samples first. See [the Arabic database guide](DATABASE-AR.md).

## Validation

```powershell
npm run build
npx prisma validate
# With services, seeded data, and the API running:
$env:INTEGRATION="1"
node --test integration.test.js
```

The integration test covers multi-store checkout, repeated checkout keys, merchant scoping, rejection of cross-store product updates, and cancellation with stock restoration. It creates test purchases and cancels their store orders. Without `INTEGRATION=1`, the integration test is skipped.

The production frontend build, Prisma validation, and integration test have passed locally. Browser-based visual verification remains incomplete.

## Current limitations

- Development prototype; not a production-ready service or a completed large-scale benchmark.
- Catalogue and dashboards cap results at 100; pagination is needed for larger workloads.
- Cash on delivery only; no payment provider or product-image upload.
- Search indexing is best-effort after product updates. A durable outbox and retry worker are not implemented.
- Category rename/delete and full product-field editing are not exposed in the UI.
- Local favourites are stored in the browser. Product photographs are illustrative, not verified merchant assets; sources are listed in `public/images/SOURCES.txt`.
- Dependency audit reports outstanding high-severity findings in Prisma tooling dependencies; review before external deployment.

## Project layout

```text
src/                  React storefront and styles
public/images/        Local illustrative images and sources
prisma/schema.prisma  Relational schema
server.js             API, authentication, cart, and order logic
seed.js               Small demo dataset and search indexing
generate-data.js      Batched synthetic workload generator
integration.test.js   API integration checks
compose.yaml          Local database and monitoring services
```
