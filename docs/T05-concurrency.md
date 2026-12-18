# T05: Locks, deadlocks and hot rows in Vendora

Raw outputs are in `docs/results/`. MySQL 8.0.46, lab dataset, separate test server (`ops/lab.sh`).
What to do during an incident is on one page: [T05-runbook.md](T05-runbook.md).

## 1. A deadlock between two marketplace transactions

`concurrency/deadlock.py` → `T05-deadlock.txt`; InnoDB's own report: `T05-innodb-status.txt`.

| Time | Checkout | Cancel |
| --- | --- | --- |
| 1 | locks product **low** | |
| 2 | | locks product **high** |
| 3 | wants **high**: waits | |
| 4 | | wants **low**: circle → **1213**, InnoDB rolls the cancel back |

In InnoDB's report, read `HOLDS THE LOCK(S)` and `WAITING FOR THIS LOCK`: both name the `PRIMARY` index of
`products`, with two different records held in opposite order. With one fixed order the same two sessions
only wait: 0 deadlocks.

## 2. The fix in `server.js`

1. **One lock order everywhere.** Checkout locks `customers` (by store id), then `products` (by product id),
   then the order counter (by store id). Cancel locks its order row, then `products` by product id.
2. **Stock before `order_items`.** The foreign key `order_items → products` takes a shared lock on the product
   row. Taking the exclusive lock afterwards would be an upgrade, and two buyers upgrading the same row deadlock.
3. **Shorter lock on the hot counter.** It is now taken last, just before the order rows are written.
4. **Retry 1213 and 1205** (`lib/transactions.js`): the whole transaction, at most 5 attempts, with a random and
   growing pause, then HTTP 503 "The store is busy". `transactions.test.js` provokes a real 1213 and a real 1205.

Cancel already sorted its products in the version we started from. What was missing was the retry, and the
order of the shared rows in checkout.

## 3. Eight workers, before and after

The same mix of checkouts and cancels for 8 s (`concurrency/workers.py` → `T05-workers.txt`):

| Version | Commits | 1213 | 1205 | Requests failed | Commits/s | p95 ms |
| --- | --- | --- | --- | --- | --- | --- |
| Before: any order, no retry | 329 | 1,479 | 0 | 1,479 | 41 | 69 |
| Any order + retry | 437 | 774 | 0 | 81 | 53 | 309 |
| **After: sorted + retry** | **544** | **0** | 0 | **0** | **66** | 126 |

Retry alone hides deadlocks, slows customers down and still fails some of them. The order removes the cause;
the retry stays for the rare rest. "Before" here is the textbook bad version, not our old code. Its p95 looks
good only because failed requests end quickly.

The same load through the real API, 8 workers (`T04-T05-api-before.txt` and `-after.txt`):

| | Checkouts | Cancels | Operations/s | p50 | p95 | Errors |
| --- | --- | --- | --- | --- | --- | --- |
| Our old `server.js` | 178 | 356 | 67 | 136 ms | 205 ms | 0 |
| New `server.js` | 215 | 430 | 81 | 110 ms | 156 ms | 0 |

Both rows were measured before the T02 indexes. With them the same test gives 62 checkouts and cancels per second (p50 139 ms, p95
205 ms), still without an error: each order now also updates 5 indexes. That is the write price described in
[T01-T02-tuning-report.md](T01-T02-tuning-report.md), section 5.

One run each, so read it as "not slower", not as an exact gain.

## 4. Hot rows

`concurrency/hot_rows.py` → `T05-hot-rows.txt`. Each transaction does 5 ms of other work.

| Hot row | Why | Measured | What we do |
| --- | --- | --- | --- |
| `app_store_order_seq`, store 1 | Every checkout of a store updates this row; store 1 has 12.3% of all orders, stores 2 and 3 about 5% | Taken first 116 tx/s, **taken last 358**, no counter 827 | Taken last (done). If store 1 ever needs more: drop the gap-free number and use `orders.id` |
| `products.stock_qty` of a best seller (products 1, 510, 816) | Every sale updates it | Locked first 119 tx/s, **locked last 380**, 8 different products 840 | One conditional UPDATE, no read before it. For a flash sale: split the stock over N rows |
| Balances, views, "sold" counters | We have none, on purpose | | Views are rows in `events`; totals are calculated when they are read |

Checkout cannot lock the stock last, because the foreign key needs it before `order_items` (section 2).

## Run it again

```bash
# in Ubuntu / WSL, kit venv active
ops/lab.sh start && ops/lab.sh load
python concurrency/deadlock.py docs/results/T05-innodb-status.txt
python concurrency/workers.py
python concurrency/hot_rows.py
```
