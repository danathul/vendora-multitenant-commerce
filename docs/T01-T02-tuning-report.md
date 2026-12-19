# T01 and T02: Query performance and indexing

The work has two stages:

| Stage | Data | Where | By |
| --- | --- | --- | --- |
| 1. Find the slow queries, try 9 indexes, price each one on INSERT | `shopdb`, 8.8 M events, shared server (2 vCPU, 3.8 GB) | [performance/evidence/Tuning.md](../performance/evidence/Tuning.md) | Dana |
| 2. Repeat at full scale, choose the final set, apply it | `shopdb_full`, 44 M events, test server | This page, `fullscale/`, `docs/results/T01-*`, `T02-*` | Final set: `sql/t02_indexes.sql` |

Stage 2 ran on MySQL 8.0.46 in WSL2, Core i7-1165G7, 7.6 GB for WSL, NVMe, buffer pool 1 GB, durable commits on. Each
read is the median of 3 runs (1 run when it takes over 10 s). The two stages used different machines: compare before and
after inside a stage, not between them.

## 1. Result

The kit's own workload, 8 threads, 120 seconds, full dataset, nothing else changed:

| | Before | After |
| --- | --- | --- |
| Statements per second | 4 | **817** |
| Statements stopped at the 20 s limit | 33 of 550 | **0 of 102,160** |
| Slowest average of a query shape | 20,003 ms (stopped) | 441 ms (30-day platform revenue) |

## 2. Where the time went (T01)

From `performance_schema` digests, ranked by total time, because a fast query that runs often can cost more than a slow one.

| Rank | Query | Share of time | Average | Rows examined per run | Cause |
| --- | --- | --- | --- | --- | --- |
| 1 | `events_for_session` | 30.1 % | 20.0 s, always stopped | 21 M until stopped | `events` has no index but the primary key |
| 2 | `product_view_funnel` | 16.1 % | 20.0 s, always stopped | 22 M | Same |
| 3 | `order_by_number` | 14.7 % | 5.4 s | 6,000,000 for 1 row | No index on `order_number` |
| 4 | `events_by_type_store` | 14.1 % | 20.0 s, always stopped | 24 M | No index |
| 5 | `abandoned_checkouts` | 6.0 % | 20.0 s, always stopped | 23 M | No index, and a second scan for `NOT EXISTS` |
| 6–9 | Store pages: recent orders, KPIs, top products, by status | 15.8 % | 1.0 to 2.8 s | All orders of the store | Index on `store_id` only: reads and sorts everything |
| 10 | `daily_revenue_platform` | 1.5 % | 3.7 s | 6,000,021 | No index on the date |

The first five are 81 % of all database time. Dana's ranking on the lab data has the same five on top.

**A bug in the kit:** its `refunds_report` reads `payments.store_id`, a column that does not exist (error 1054), so it
never appears in the kit's timings. Dana joins `orders` to get the store; at full scale we group by `tenant_id`, which
`payments` has.

The historical index results below use the original query. The [Azure replay](FINAL-REPORT.md#abandoned-checkouts-on-azure-t01-t02-t06) isolates the subsequent month-first rewrite, now used by the project benchmark.

## 3. The indexes we kept (T02)

Created one at a time, measured on store 1, the biggest store (719,310 orders).

| Index | Query it is for | Before | After | Rows examined | Build | Size |
| --- | --- | --- | --- | --- | --- | --- |
| `events (session_id, event_type)` | Events of a session | 14,620 ms | 0.31 ms | 44,000,041 → 10 | 204 s | 2,306 MB |
| `events (store_id, occurred_at, event_type)` | Events by type, 7 days | 15,386 ms | 48 ms | 44,000,036 → 64,686 | 126 s | 1,237 MB |
| | Abandoned checkouts | 16,437 ms | 89 ms | 44,008,860 → 18,248 | | |
| `events (product_id, event_type, session_id)` | Product view funnel | 17,504 ms | 105 ms | 44,000,036 → 84,937 | 305 s | 2,567 MB |
| `orders UNIQUE (order_number)` | Find an order | 1,559 ms | 0.44 ms | 6,000,000 → 1 | 25 s | 183 MB |
| `orders (store_id, created_at, id, total, status)` | 20 newest orders | 2,058 ms | 1.5 ms | 719,330 → 20 | 23 s | 196 MB |
| | 30-day KPIs | 1,584 ms | 12.5 ms | 719,310 → 37,664 | | |
| | Top products, 30 days | 2,169 ms | 534 ms | 900,628 → 218,982 | | |
| | Our merchant page | 1,997 ms | 1.9 ms | 719,361 → 51 | | |
| `orders (store_id, shipping_city, created_at)` | Orders of a city | 67 ms | 0.84 ms | 24,567 → 50 | 31 s | 243 MB |
| `orders (created_at, status, total)` | Platform revenue, 30 days | 1,212 ms | 196 ms | 6,000,030 → 315,196 | 20 s | 169 MB |
| `customers (store_id, last_name)` | Find a customer | 5.3 ms | 0.76 ms | 1,298 → 20 | 6 s | 42 MB |
| `payments (status, created_at, tenant_id, amount)` | Refunds report | 1,361 ms | 14 ms | 5,975,960 → 26,912 | 24 s | 195 MB |
| `products FULLTEXT (title)` | Shop search without Elasticsearch | `LIKE '%lamp%'` 4.5 ms | 1.9 ms | 8,283 → 100 | 3 s | |

Full plans: `docs/results/T02-plans.txt`.

**How the columns are ordered.** First the columns compared with `=`, then the range or the sort column, then columns
that are only read, so that MySQL does not open the row at all ("covering").

**Why they were not free to choose:**

- The unique index on `order_number` is also a rule: the API finds orders by it, and two orders with one number would be a
  bug. Dana left it non-unique so as not to add a rule without the team. The 6 million existing numbers are unique.
- The merchant page now sorts by `created_at DESC, id DESC`. It used to sort by `id` alone, which this index cannot serve
  (Dana's note in `performance/README.md`). Orders made by the app get both in the same order, so the page looks the same.
- FULLTEXT is worth it for what it finds, more than for the 2.6 ms: several words in any order, best match first. A word
  that matches nothing makes `LIKE` read all 60,001 titles.

## 4. What we rejected or removed

| Index | Evidence | Decision |
| --- | --- | --- |
| `orders (store_id, status, created_at)` | With `status` at the end of the store index, the query without it takes 1.7 to 40 ms in five cases (with it: 1 to 2 ms). Dana measured +34 % on INSERT for it | Not worth it |
| `orders (customer_id, created_at)` | 0.30 ms → 0.33 ms: a customer has about 4 orders, sorting them costs nothing | Not worth it |
| `fk_orders_store (store_id)` | Redundant: our indexes start with `store_id`. We put it back, made it `INVISIBLE`, compared four queries (no difference beyond noise), then dropped it | Removed. MySQL drops it by itself when the new index is created |
| `order_items.fk_items_product` | Not used in the workload | Kept: the foreign key to `products` needs it |

Audit after the workload (`docs/results/T02-audit.txt`): no redundant index left. `ft_products_title` shows as unused only
because the kit's workload has no text search.

## 5. The price: slower writes

200,000 rows, batches of 1,000, one durable COMMIT per batch (`docs/results/T02-write-tax.txt`):

| Table | Indexes besides the primary key | Rows per second | Redo written |
| --- | --- | --- | --- |
| orders | 0 | 65,703 | 40 MB |
| orders | 5 (our 4 and the customer foreign key) | 26,900 (-59 %) | 85 MB |
| events | 0 | 70,092 | 34 MB |
| events | 3 | 32,902 (-53 %) | 72 MB |

Dana priced each index alone, 50,000 rows, 3 shuffled rounds: the session and product indexes cost most (+81 % and +80 %
each on `events`), the store index on `events` least (+27 %).

We accept it. In the workload an event INSERT takes 10.9 ms on average, about the same as before (10.4 ms), because the time goes to the
durable COMMIT. The indexes cost most in bulk loads: **load first, then create them** (`sql/t02_indexes.sql` runs after
`load.sh`).

## 6. What is still slow

- **Platform revenue over 30 days**, 441 ms under load: it must add up about 315,000 orders. The next step would be a
  summary table per day, not another index. An administrator opens it a few times a day, so we left it.
- **Top products of store 1**, 534 ms: 37,664 orders, each with its items. Small stores take a few ms.

## 7. Run it again

The commands are in [README.md](../README.md), section "Validation". `sql/t02_indexes.sql` must run again after
every `load.sh`, which drops the kit's tables.
