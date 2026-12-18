# T04: Transactions in Vendora

Every claim names the test that shows it. Raw outputs are in `docs/results/`. Measured on MySQL 8.0.46
(Ubuntu 24.04 in WSL2), lab dataset (scale 0.2, seed 42), on a separate test server (`ops/lab.sh`).

## 1. Our transactions, their rules, level and pattern

All write transactions go through `runTx` in `lib/transactions.js`: REPEATABLE READ, and at most 5
attempts, only after error 1213 or 1205.

| Transaction | Rules that must always hold | Level | Pattern that protects them |
| --- | --- | --- | --- |
| **Checkout** `POST /api/checkout` | Stock never below 0. All stores of the cart are ordered, or none. One click = one purchase. Order numbers are unique per store | REPEATABLE READ + retry | `UPDATE … SET stock_qty = stock_qty - n WHERE id = ? AND stock_qty >= n`, then check the row count. `UNIQUE (app_user_id, request_key)`. Counter row read with `FOR UPDATE` |
| **Cancel** `POST /api/orders/:id/cancel` | Only a pending order of this customer. Stock returns exactly once | REPEATABLE READ + retry | `UPDATE orders … WHERE status = 'pending'`: the second cancel changes 0 rows and stops. Stock is added as a delta |
| **Order status** `POST /api/merchant/orders/:id` | pending → shipped → delivered. One captured payment per delivered order | REPEATABLE READ + retry | `UPDATE orders … WHERE status IN (previous)` first: the row lock makes the second click wait, then it changes 0 rows |
| **Register merchant** `POST /api/register` | Tenant, store, approval and login exist together or not at all. One login per e-mail | REPEATABLE READ + retry | One transaction, `UNIQUE (email)` |
| **Edit product** `POST /api/merchant/products` | A save never overwrites sales or another person's edit | One statement (autocommit) | Optimistic: the old name, price, category and visibility are in the `WHERE`, like a version number (0 rows → HTTP 409). Stock is saved as a difference |
| **Merchant dashboard** `GET /api/merchant` | Orders and stock belong to the same moment | REPEATABLE READ, reads only | Both lists read from one snapshot |

We never use READ UNCOMMITTED. SERIALIZABLE would also be correct, but needs a retry for almost every
conflict (section 3). The kit's tables have no `version` column and we may not change them, so the product
edit compares the old values instead.

**Golden rules.** Transactions are short and hold one business action. Nothing external happens inside:
Redis, Elasticsearch and the `events` row come after COMMIT. A retry runs the whole transaction again from
its first SELECT. A failed business rule ("Insufficient stock") is never retried.

## 2. Anomalies reproduced (two sessions, our tables)

`concurrency/anomalies.py` → `docs/results/T04-anomalies.txt`

| Level | Lost update (stock 74, sell 3 and 2, correct: 69) | Write skew ("delivered" clicked twice) | Read skew (order total / sum of items) |
| --- | --- | --- | --- |
| READ UNCOMMITTED | 72, a sale is lost | 2 payments | 10 / 20 |
| READ COMMITTED | 72, a sale is lost | 2 payments | 10 / 20 |
| REPEATABLE READ | 72, a sale is lost | 2 payments | 10 / 10 |
| SERIALIZABLE | correct after retry (one side gets 1213) | 1 payment (one side gets 1213) | 10 / 10, the writer waits |
| **Our pattern at REPEATABLE READ** | **69** | **1 payment** | **10 / 10** |

So the default level does not stop the first two: the way the statement is written does.

## 3. The last 100 units

**In SQL**, 320 attempts, 8 workers, 100 units (`concurrency/last_100.py` → `T04-last-100.txt`):

| Checkout written as | Orders sold | Stock left | Retries | Attempts/s |
| --- | --- | --- | --- | --- |
| Read, then write back | **320: 220 oversold** | 59 | 0 | 264 |
| The same at SERIALIZABLE + retry | 100 | 0 | 589 | 289 |
| `SELECT … FOR UPDATE` | 100 | 0 | 0 | 585 |
| Compare the old value + retry | 100 | 0 | 698 | 403 |
| **Conditional UPDATE (the app)** | 100 | 0 | 0 | 581 |

**Through the real API** (`concurrency/checkout_http.mjs` → `T04-T05-api-before.txt`, `T04-T05-api-after.txt`):

| Test | Before our changes | After |
| --- | --- | --- |
| 320 buyers, 100 units | 100 sold, stock 0 | 100 sold, stock 0 |
| 5 identical clicks | 1 purchase | 1 purchase |
| 20 units sold while the merchant's edit form is open, then Save | **Stock back to 1000: the 20 sales were lost** | Stock 980 |
| Two people save the same product version | **Both accepted, the first edit is lost** | One 200, one 409 |

Checkout was already safe. The test found the real lost update in the **product form**: it wrote back the
stock number the merchant had seen. That is what we fixed, in `server.js` and `src/main.jsx`.

## 4. Durability

Settings: `sql/t05_t07_server_settings.sql`. Crash test: `ops/crash_test.py` → `T07-crash-test.txt`.
8 workers insert orders, `kill -9`, restart, then compare with what the clients were told (2 rounds each):

| `innodb_flush_log_at_trx_commit` | Orders acknowledged | Lost | Orders/s | Open UPDATE on 100,000 rows |
| --- | --- | --- | --- | --- |
| **1 (ours)** | 17,769 | **0** | 2,962 | undone |
| 2 (the kit's `setup.sh`) | 73,383 | 0 | 12,230 | undone |
| 0 | 80,341 | **16** | 13,390 | undone |

`kill -9` stops MySQL, not the operating system. Level 2 lost nothing here, but can lose about 1 second of
orders in a power cut, which this test cannot show. We use **1** with `sync_binlog = 1`. It is about 4 times
slower for single-row inserts, but still about 45 times more than the 66 checkouts/s of the T05 test.
**The kit's `setup.sh` sets 2, so run our settings file after it.**

## Run it again

```bash
# in Ubuntu / WSL, with the kit's venv active (in ~/db102-capstone-kit unless KIT is set)
ops/lab.sh start && ops/lab.sh load      # a separate server on port 3316, not your shopdb
python concurrency/anomalies.py
python concurrency/last_100.py
python ops/crash_test.py
```

`concurrency/checkout_http.mjs` needs the API running against that server (`DATABASE_URL` with port 3316).
