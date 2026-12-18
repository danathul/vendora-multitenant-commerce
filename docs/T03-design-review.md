# T03 Design review checklist

The kit's schema (`shopdb`) plus Vendora's `app_*` tables, checked against the T03
design review checklist. The numbers come from `sql/t03_sizes.sql` and `fullscale/cold_query.py`
(raw outputs: `docs/results/T03-*.txt`). `sql/t03_cold_query.sql` is the same query to run by hand.

| # | Item | Status | Evidence / note |
| --- | --- | --- | --- |
| 1 | Tenancy model chosen and written down | Done | docs/T03-ADR-tenancy.md |
| 2 | Tenant key on every tenant-scoped table, NOT NULL | Done | `tenant_id INT UNSIGNED NOT NULL` on stores, products, customers, orders, order_items, payments, events; app tables carry it too (`app_users.tenant_id` is NULL for customers and admins by design) |
| 3 | Composite FKs include the tenant key | Not met (kit) | The kit's FKs are single-column (`orders.store_id → stores.id`). A row could point at another tenant's parent. Week 4/5 option: `UNIQUE (tenant_id, id)` on parents plus FK `(tenant_id, store_id)`. The API never writes a cross-tenant reference |
| 4 | Natural keys unique within a tenant | Partly | `UNIQUE (store_id, sku)` and `UNIQUE (store_id, email)` exist; `order_number` had no unique key: `sql/t02_indexes.sql` adds it. New order numbers come from `app_store_order_seq` |
| 5 | Every index used by tenant queries starts with the tenant key | Done in T02 | The kit has only the FK indexes, and none on `events`. `sql/t02_indexes.sql` adds `(store_id, created_at, …)` and others. Exceptions on purpose: platform reports, and lookups by a unique value (session, order number) |
| 6 | PK chosen for the workload | Done | Surrogate `AUTO_INCREMENT`; tenant-first PK compared with cold queries, see ADR |
| 7 | Tenant isolation enforced in one place and tested | Done | `owned()` in server.js; integration.test.js checks merchant A against merchant B |
| 8 | Types sized for 3 years | Done | BIGINT ids on the large tables, DECIMAL money, `DATETIME`. Times are stored as UTC by the app (Node sends UTC) |
| 9 | Generator: seeded, skewed, time-ordered, references correct | Done (kit) | Kit generator, seed 42; store 1 has 11.99% of all orders, the next three 5.13%, 5.02% and 4.14%, the smallest 490 orders |
| 10 | Size estimate: bytes/row × rows × growth | Done | "Size" below |
| 11 | Bulk load measured (rows/s) and repeatable | Done | 71.9 M rows in 539 s: 133,000 rows/s |
| 12 | Plan to move a large tenant | Written | Below |

## Measurement spec

| Item | Value |
| --- | --- |
| Machine | Intel Core i7-1165G7 (8 threads), 16 GB class laptop of which WSL2 may use 7.6 GB, NVMe SSD (WD SN530) |
| OS | Ubuntu 24.04 in WSL2 on Windows 11 |
| MySQL | 8.0.46 |
| innodb_buffer_pool_size | 1024 MB (kit default): about one eighth of the data |
| Durability | `innodb_flush_log_at_trx_commit = 1`, `sync_binlog = 1` |
| Dataset | `shopdb_full`, scale 1, seed 42 |
| Load | 539 s, 71,932,236 rows, 133,000 rows/s. `load.sh` switches the binlog and key checks off while loading |
| Size | 7.87 GB (6.34 GB data, 1.53 GB indexes), before our indexes |

## Size

| Table | Rows | Data MB | Index MB | Bytes per row |
| --- | --- | --- | --- | --- |
| events | 43,999,992 | 4,254 | 0 | 102 |
| order_items | 14,395,922 | 884 | 837 | 66 |
| orders | 6,000,000 | 703 | 332 | 124 |
| payments | 5,975,940 | 478 | 274 | 86 |
| customers | 1,500,001 | 171 | 115 | 120 |
| products | 60,001 | 7 | 3 | 114 |

The data covers two years. At the same pace, after three more years there is 2.5 times as much: `events` alone would grow
from 4.2 to about 10 GB, which is why it is the table we partition ([T06](T06-partitioning.md)).

## Cold query: small store vs store 1

The 20 newest orders of a store, on the kit's schema (only the foreign key index on `store_id`). The server is
restarted with an empty cache before each cold run. Median of 3.

| Store | Orders in store | Cold time (ms) | Pages read from disk | Warm time (ms) |
| --- | --- | --- | --- | --- |
| Small: 150 | 4,659 | 1,102 | 4,498 | 16 |
| Big: 1 | 719,310 | 11,804 | 45,711 | 1,478 |

- The store's rows are spread over the whole table, because the primary key follows time and not the store. Store 150
  needs almost one page **per order**. For store 1 that means 45,711 pages of 16 KB: practically the whole 703 MB table.
- The query returns 20 rows but reads and sorts every order of the store. A warm cache does not save store 1.
- Two ways out: cluster by store (`PRIMARY KEY (store_id, id)`, see the ADR) or an index that is already sorted
  by store and time. We chose the index, because the schema belongs to the kit:

| Store | Cold time (ms) | Pages read from disk | Warm time (ms) |
| --- | --- | --- | --- |
| 150 | 1,102 → **62** | 4,498 → **287** | 16 → 1.0 |
| 1 | 11,804 → **9** | 45,711 → **42** | 1,478 → 0.7 |

With the T02 indexes, store 1 is now faster than store 150. MySQL reads the index on `created_at` backwards until it has 20
orders of store 1: it needs few steps, because every eighth order is from that store.

## Moving a large tenant (plan)

1. Export by tenant, children after parents:
   `mysqldump --single-transaction --where="tenant_id = 1" shopdb_full tenants stores products customers orders order_items payments events`
   (`tenants` needs `--where="id = 1"`: dump it in a separate command).
2. Load into the new server with the same schema; ids stay the same, so no remapping.
3. Replay writes made during the copy from the binlog filtered by tenant, or freeze the
   tenant's writes for the switch.
4. Point the tenant's traffic at the new server (the router keys on `tenant_id`).
5. Verify row counts and `SUM(total)` per tenant on both sides, then delete the old rows in
   batches by primary key.
