"""T05: find the hot rows and measure what they cost. 8 workers, --seconds per run (default 5).

  1. Which rows does (almost) every order touch? Read from the data.
  2. Stock: all buyers on one product, or spread over 8.
  3. Order counter: how long one checkout keeps the store's app_store_order_seq row locked.
"""
import argparse
import time

from db import STORE, connect, one, q, run_workers, setup

args = argparse.ArgumentParser()
args.add_argument("--seconds", type=float, default=5)
args = args.parse_args()
WORKERS, WORK = 8, 0.005  # 5 ms of other work inside the transaction, as in the lecture
c0 = connect()
print(f"MySQL {one(c0, 'SELECT VERSION()')}: {WORKERS} workers, {args.seconds:g} s per run")

print("\n1. Rows shared by many orders")
total = one(c0, "SELECT COUNT(*) FROM orders")
for store, n in q(c0, "SELECT store_id, COUNT(*) n FROM orders GROUP BY store_id ORDER BY n DESC LIMIT 3"):
    print(f"  app_store_order_seq, store {store}: {100 * n / total:.1f}% of all orders")
for product, n in q(c0, "SELECT product_id, COUNT(*) n FROM order_items GROUP BY product_id ORDER BY n DESC LIMIT 3"):
    print(f"  products, id {product}: in {n} order lines")


def measure(body):
    done = [0] * WORKERS
    end = time.perf_counter() + args.seconds

    def work(i):
        c = connect()
        while time.perf_counter() < end:
            body(c, i)
            done[i] += 1
        c.close()

    seconds = run_workers(WORKERS, work)
    return sum(done) / seconds


_, products = setup([10_000_000] * WORKERS)
TAKE = "UPDATE products SET stock_qty = stock_qty - 1 WHERE id = %s AND stock_qty >= 1"
COUNT = "UPDATE app_store_order_seq SET next_seq = next_seq + 1 WHERE store_id = %s"


def tx(*steps):
    def body(c, i):
        q(c, "START TRANSACTION")
        for s in steps:
            s(c, i)
        q(c, "COMMIT")

    return body


def work(c, i):
    time.sleep(WORK)


def one_product(c, i):
    q(c, TAKE, products[0])


def own_product(c, i):
    q(c, TAKE, products[i])


def counter(c, i):
    q(c, COUNT, STORE)


def row(name, speed):
    print(f"  {name:<52}{speed:>6.0f} tx/s")


print("\n2. Stock row")
row("one product, lock taken first, then 5 ms of work", measure(tx(one_product, work)))
row("one product, 5 ms of work first, lock taken last", measure(tx(work, one_product)))
row("8 different products, lock first", measure(tx(own_product, work)))

print("\n3. Order counter of one store (every buyer has a different product)")
row("counter taken first, then 5 ms of work", measure(tx(counter, own_product, work)))
row("counter taken last, right before COMMIT", measure(tx(own_product, work, counter)))
row("no counter (upper limit)", measure(tx(own_product, work)))
