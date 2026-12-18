"""T05: 8 workers check out and cancel on the same 5 products, before and after the fix.

Each worker: checkout (take one unit of each product, insert the order), then cancel it (give the
units back). 2 ms of "application work" between statements, as in the lecture. Options:
  --seconds 8   --workers 8
Reports commits, deadlocks (1213), timeouts (1205) and requests that failed for the customer.
"""
import argparse
import random
import sys
import time

import pymysql

from db import DEADLOCK, TIMEOUT, connect, insert_order, one, q, run_workers, setup

args = argparse.ArgumentParser()
args.add_argument("--seconds", type=float, default=8)
args.add_argument("--workers", type=int, default=8)
args = args.parse_args()
START = 1_000_000


def run(ordered, attempts):
    who, products = setup([START] * 5)
    n = {k: [0] * args.workers for k in ("commit", "1213", "1205", "failed")}
    times = [[] for _ in range(args.workers)]
    end = time.perf_counter() + args.seconds

    def transaction(c, i, body):
        """One customer request. True when it committed."""
        t = time.perf_counter()
        for attempt in range(1, attempts + 1):
            try:
                q(c, "START TRANSACTION")
                result = body()
                q(c, "COMMIT")
                n["commit"][i] += 1
                times[i].append((time.perf_counter() - t) * 1000)
                return result
            except pymysql.err.MySQLError as e:
                q(c, "ROLLBACK")
                if e.args[0] not in (DEADLOCK, TIMEOUT):
                    raise
                n[str(e.args[0])][i] += 1
                if attempt < attempts:
                    time.sleep(random.random() * 0.02 * 2**attempt)
        n["failed"][i] += 1
        return None

    def basket():
        return sorted(products) if ordered else random.sample(products, len(products))

    def work(i):
        c = connect()

        def checkout():
            for p in basket():
                q(c, "UPDATE products SET stock_qty = stock_qty - 1 WHERE id = %s AND stock_qty >= 1", p)
                time.sleep(0.002)
            return insert_order(c, who, products)

        def cancel(order):
            if q(c, "UPDATE orders SET status = 'cancelled' WHERE id = %s AND status = 'pending'", order) != 1:
                raise RuntimeError("order was not pending")
            for p in basket():
                q(c, "UPDATE products SET stock_qty = stock_qty + 1 WHERE id = %s", p)
                time.sleep(0.002)
            return True

        while time.perf_counter() < end:
            order = transaction(c, i, checkout)
            if order:
                transaction(c, i, lambda: cancel(order))
        c.close()

    seconds = run_workers(args.workers, work)
    c = connect()
    open_orders = one(c, "SELECT COUNT(*) FROM orders WHERE customer_id = %s AND status = 'pending'", who[1])
    marks = ",".join(["%s"] * len(products))
    stocks = {r[0] for r in q(c, f"SELECT stock_qty FROM products WHERE id IN ({marks})", *products)}
    every = sorted(x for t in times for x in t)
    return {k: sum(v) for k, v in n.items()} | {
        "per_s": sum(n["commit"]) / seconds,
        "p95": every[int(len(every) * 0.95)],
        "stock_ok": stocks == {START - open_orders},
    }


print(f"MySQL {one(connect(), 'SELECT VERSION()')}: {args.workers} workers, {args.seconds:g} s per run\n")
print(f"{'version':<32}{'commits':>8}{'1213':>7}{'1205':>6}{'failed':>8}{'commits/s':>11}{'p95 ms':>8}  stock")
results = []
for name, ordered, attempts in [
    ("before: any order, no retry", False, 1),
    ("any order + retry", False, 5),
    ("after: sorted ids + retry", True, 5),
]:
    r = run(ordered, attempts)
    results.append(r)
    print(f"{name:<32}{r['commit']:>8}{r['1213']:>7}{r['1205']:>6}{r['failed']:>8}{r['per_s']:>11.0f}{r['p95']:>8.0f}"
          f"  {'correct' if r['stock_ok'] else 'WRONG'}")
last = results[-1]
sys.exit(0 if last["1213"] == 0 and last["failed"] == 0 and all(r["stock_ok"] for r in results) else 1)
