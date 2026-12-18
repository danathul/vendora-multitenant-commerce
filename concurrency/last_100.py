"""T04: sell the last 100 units. 8 workers, 320 attempts, five ways to write the same checkout.

Correct = exactly 100 orders and stock 0. The app uses "database calculates"; checkout_http.mjs
runs the same test through the real API. Exit code 1 if a safe version oversells.
"""
import sys
import threading

import pymysql

from db import DEADLOCK, TIMEOUT, connect, insert_order, one, q, run_workers, setup

WORKERS, ATTEMPTS, UNITS = 8, 320, 100
READ = "SELECT stock_qty FROM products WHERE id = %s"


def write_back(c, p):
    s = one(c, READ, p)
    if s < 1:
        return False
    q(c, "UPDATE products SET stock_qty = %s WHERE id = %s", s - 1, p)
    return True


def lock_read(c, p):
    s = one(c, READ + " FOR UPDATE", p)
    if s < 1:
        return False
    q(c, "UPDATE products SET stock_qty = %s WHERE id = %s", s - 1, p)
    return True


class Conflict(Exception):
    pass


def compare(c, p):
    """Optimistic, like a version number: the kit's table has none, so compare the old value."""
    s = one(c, READ, p)
    if s < 1:
        return False
    if q(c, "UPDATE products SET stock_qty = %s WHERE id = %s AND stock_qty = %s", s - 1, p, s) != 1:
        raise Conflict
    return True


def atomic(c, p):
    return q(c, "UPDATE products SET stock_qty = stock_qty - 1 WHERE id = %s AND stock_qty >= 1", p) == 1


def run(take, level):
    who, [p] = setup([UNITS])
    lock, left = threading.Lock(), [ATTEMPTS]
    sold, retries = [0] * WORKERS, [0] * WORKERS

    def work(i):
        c = connect(level)
        while True:
            with lock:
                if left[0] == 0:
                    break
                left[0] -= 1
            while True:
                try:
                    q(c, "START TRANSACTION")
                    ok = take(c, p)
                    if ok:
                        insert_order(c, who, [p])
                    q(c, "COMMIT" if ok else "ROLLBACK")
                    sold[i] += ok
                    break
                except Conflict:
                    q(c, "ROLLBACK")
                    retries[i] += 1
                except pymysql.err.MySQLError as e:
                    q(c, "ROLLBACK")
                    if e.args[0] not in (DEADLOCK, TIMEOUT):
                        raise
                    retries[i] += 1
        c.close()

    seconds = run_workers(WORKERS, work)
    c = connect()
    return sum(sold), one(c, READ, p), sum(retries), ATTEMPTS / seconds


rows = [
    ("read, then write back", write_back, "REPEATABLE READ", False),
    ("same, SERIALIZABLE + retry", write_back, "SERIALIZABLE", True),
    ("lock the read (FOR UPDATE)", lock_read, "REPEATABLE READ", True),
    ("compare old value + retry", compare, "REPEATABLE READ", True),
    ("database calculates (the app)", atomic, "REPEATABLE READ", True),
]
print(f"MySQL {one(connect(), 'SELECT VERSION()')}: {ATTEMPTS} attempts, {WORKERS} workers, {UNITS} units\n")
print(f"{'checkout written as':<32}{'correct':<9}{'orders':>7}{'stock':>7}{'retries':>9}{'attempts/s':>12}")
bad = False
for name, take, level, must_hold in rows:
    orders, stock, retries, speed = run(take, level)
    ok = orders == UNITS and stock == 0
    bad |= must_hold and not ok
    print(f"{name:<32}{'yes' if ok else 'NO':<9}{orders:>7}{stock:>7}{retries:>9}{speed:>12.0f}")
sys.exit(1 if bad else 0)
