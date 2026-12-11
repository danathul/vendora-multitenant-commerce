# ADR-001: Tenancy model and primary keys

Status: accepted · Course: Advanced Database Systems (10636415), Fall 2026 · Topic: T03

## Context

Vendora is a multi-tenant e-commerce platform: about 200 stores owned by about 180
merchants (tenants) share one MySQL 8.4 server. The data is very uneven: store 1 holds
about 12% of all orders, stores 2–4 about 5% each, and most stores are tiny. Every team
uses the DB-102 capstone kit's schema (`shopdb`, 8 tables) and its dataset (seed 42):
scale 0.2 has 1.2 M orders and 8.8 M events, scale 1 has 6 M orders and 44 M events
(about 78 M rows).

The application also needs things the kit's schema has no place for: logins, store
approval, a checkout idempotency key and a per-store order-number counter.

## Options

| Option | Isolation | Cost at 200 tenants | Schema changes | Cross-tenant reports |
| --- | --- | --- | --- | --- |
| Shared schema, `tenant_id` on every row | By the application (every query filters) | One set of tables and one buffer pool | Once | One query |
| Schema per tenant | By the database (separate tables) | 200 × 8 tables; table cache and file handles grow | 200 times | UNION over 200 schemas |
| Database per tenant | Strongest; per-tenant backup and move | 200 databases to run, back up and upgrade | 200 times | Needs a warehouse |

## Decision

1. **Shared schema with `tenant_id` on every tenant-scoped row**, as the kit's schema does.
   `tenant_id` is denormalized onto `orders`, `order_items`, `payments` and `events`,
   even though it is derivable through `store_id`, because every query, every index and
   (week 10) every shard key starts with "which tenant?".
2. **Surrogate `AUTO_INCREMENT` primary keys** (`BIGINT UNSIGNED` on the large tables).
   Inserts append to the right edge of the clustered index, and the loader writes rows in
   PK order. The trade-off: one store's rows are spread over the whole table, so a cold
   query for one store touches many pages. A tenant-first key such as
   `PRIMARY KEY (store_id, id)` would cluster each store's rows together; we measure the
   difference (sql/t03_cold_query.sql) instead of switching, because the kit's schema is shared.
3. **Tenant isolation is enforced in one place in the API.** The merchant's tenant comes
   from the server session, never from the request (`owned()` in server.js). Every
   merchant read and write carries `store_id` and `tenant_id` in its `WHERE`. The
   integration test checks that merchant A cannot read or change merchant B's rows.
4. **App tables beside the kit's 8 tables** (sql/app_tables.sql), named `app_*`, which
   carry `tenant_id` / `store_id` but have **no foreign keys to the kit's tables**. The
   kit's `load.sh` drops and recreates its tables; an FK to `stores` or `orders` would make
   that fail. The application checks those references.
5. **Order numbers come from `app_store_order_seq`** (one row per store, locked with
   `SELECT … FOR UPDATE`), because `orders.order_number` has no index in the kit and
   `MAX(order_number)` per checkout would scan the store's orders.

## Consequences

- Good: one schema to change, index and back up; platform-wide reports are single queries;
  every team's numbers are comparable.
- Risk: a query that forgets the tenant filter leaks data. Mitigation: one helper resolves
  the tenant, and the test suite checks cross-tenant access.
- Risk: store 1 is a noisy neighbour. Its counter row in `app_store_order_seq` is a hot row
  that serializes its checkouts (T05), and it will be the hot shard in week 10.
- Moving a large tenant out later means exporting by `tenant_id` from every table
  (see docs/T03-design-review.md, last item).
