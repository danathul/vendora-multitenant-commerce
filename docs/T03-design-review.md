# T03 Design review checklist

The kit's schema (`shopdb`) plus Vendora's `app_*` tables, checked against the T03
design review checklist. Numbers marked **[measure]** come from sql/t03_sizes.sql and
sql/t03_cold_query.sql on your own machine.

| # | Item | Status | Evidence / note |
| --- | --- | --- | --- |
| 1 | Tenancy model chosen and written down | Done | docs/T03-ADR-tenancy.md |
| 2 | Tenant key on every tenant-scoped table, NOT NULL | Done | `tenant_id INT UNSIGNED NOT NULL` on stores, products, customers, orders, order_items, payments, events; app tables carry it too (`app_users.tenant_id` is NULL for customers and admins by design) |
| 3 | Composite FKs include the tenant key | Not met (kit) | The kit's FKs are single-column (`orders.store_id → stores.id`). A row could point at another tenant's parent. Week 4/5 option: `UNIQUE (tenant_id, id)` on parents plus FK `(tenant_id, store_id)`. The API never writes a cross-tenant reference |
| 4 | Natural keys unique within a tenant | Partly | `UNIQUE (store_id, sku)` and `UNIQUE (store_id, email)` exist; `order_number` has no unique key (week 3 omission); new order numbers come from `app_store_order_seq` |
| 5 | Every index used by tenant queries starts with the tenant key | Partly | Only the FK indexes (`fk_orders_store` …) exist; `events` has none. Person 2 adds `(store_id, created_at)` etc. in T02 |
| 6 | PK chosen for the workload | Done | Surrogate `AUTO_INCREMENT`; tenant-first PK compared with cold queries, see ADR |
| 7 | Tenant isolation enforced in one place and tested | Done | `owned()` in server.js; integration.test.js checks merchant A against merchant B |
| 8 | Types sized for 3 years | Done | BIGINT ids on the large tables, DECIMAL money, `DATETIME`. Times are stored as UTC by the app (Node sends UTC) |
| 9 | Generator: seeded, skewed, time-ordered, references correct | Done (kit) | Kit generator, seed 42; store 1 ≈ 12% of orders **[measure: skew query]** |
| 10 | Size estimate: bytes/row × rows × growth | **[measure]** | sql/t03_sizes.sql gives bytes/row and MB per table |
| 11 | Bulk load measured (rows/s) and repeatable | **[measure]** | `time scripts/load.sh full`, then rows / seconds |
| 12 | Plan to move a large tenant | Written | Below |

## Measurement spec (fill in)

| Item | Value |
| --- | --- |
| Machine (CPU, RAM, disk) | |
| OS | |
| MySQL version | |
| innodb_buffer_pool_size | 1024 MB (kit default) |
| Dataset | shopdb_full, scale 1, seed 42 |
| Load time (`time scripts/load.sh full`) | |
| Rows loaded | |
| Rows/s | |
| Total size (GB) | |

## Cold query: small store vs store 1 (fill in, median of 3)

| Store | Orders in store | Cold time (ms) | Pages read from disk | Warm time (ms) |
| --- | --- | --- | --- | --- |
| Small: | | | | |
| Big: 1 | | | | |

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
