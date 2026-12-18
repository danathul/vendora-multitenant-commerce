"""Shared by the T04 / T05 scripts: connections, test rows, worker threads.

Connection: DB102_HOST (127.0.0.1), DB102_PORT (3316, the private server of ops/lab.sh),
DB102_USER / DB102_PASSWORD (db102 / db102), DB102_DB (shopdb). The default port is on purpose NOT
3306: these tests fight over locks and write test orders, so they belong on a test server.
Needs pymysql: use the kit's virtual environment.
"""
import os
import threading
import time
import uuid

import pymysql

STORE = 1  # the kit's biggest store
DEADLOCK, TIMEOUT = 1213, 1205


def connect(level="REPEATABLE READ"):
    c = pymysql.connect(
        host=os.environ.get("DB102_HOST", "127.0.0.1"),
        port=int(os.environ.get("DB102_PORT", "3316")),
        user=os.environ.get("DB102_USER", "db102"),
        password=os.environ.get("DB102_PASSWORD", "db102"),
        database=os.environ.get("DB102_DB", "shopdb"),
        autocommit=True,
    )
    q(c, f"SET SESSION TRANSACTION ISOLATION LEVEL {level}")
    return c


def q(c, sql, *args):
    """Run one statement. Returns the rows of a SELECT, the matched row count of a write."""
    with c.cursor() as cur:
        n = cur.execute(sql, args or None)
        return cur.fetchall() if cur.description else n


def one(c, sql, *args):
    return q(c, sql, *args)[0][0]


def setup(stocks):
    """Create one test customer and one test product per stock value. Returns (customer, [ids])."""
    c = connect()
    tenant = one(c, "SELECT tenant_id FROM stores WHERE id = %s", STORE)
    tag = f"{time.time_ns():x}"
    with c.cursor() as cur:
        cur.execute(
            "INSERT INTO customers (tenant_id, store_id, email, first_name, last_name, country_code, created_at)"
            " VALUES (%s, %s, %s, 'Load', 'Tester', 'PS', UTC_TIMESTAMP())",
            (tenant, STORE, f"conc-{tag}@vendora.test"),
        )
        customer = cur.lastrowid
        products = []
        for i, stock in enumerate(stocks):
            cur.execute(
                "INSERT INTO products (tenant_id, store_id, sku, title, category, price, stock_qty, is_active, created_at)"
                " VALUES (%s, %s, %s, 'Concurrency test product', 'Test', 10, %s, 0, UTC_TIMESTAMP())",
                (tenant, STORE, f"C-{tag}-{i}", stock),
            )
            products.append(cur.lastrowid)
    c.close()
    return (tenant, customer), products


def insert_order(c, who, products, status="pending"):
    """The order + items part of a checkout, one unit of each product. Returns the order id."""
    tenant, customer = who
    n = len(products)
    with c.cursor() as cur:
        cur.execute(
            "INSERT INTO orders (tenant_id, store_id, customer_id, order_number, status, channel, currency,"
            " subtotal, total, item_count, shipping_country, created_at, updated_at)"
            " VALUES (%s, %s, %s, %s, %s, 'web', 'USD', %s, %s, %s, 'PS', UTC_TIMESTAMP(), UTC_TIMESTAMP())",
            (tenant, STORE, customer, f"T{uuid.uuid4().hex[:20]}", status, 10 * n, 10 * n, n),
        )
        order = cur.lastrowid
        cur.executemany(
            "INSERT INTO order_items (tenant_id, order_id, product_id, quantity, unit_price, line_total)"
            " VALUES (%s, %s, %s, 1, 10, 10)",
            [(tenant, order, p) for p in products],
        )
    return order


def run_workers(n, work):
    """Run work(worker_number) on n threads at the same time; re-raise the first error."""
    errors, barrier = [], threading.Barrier(n)

    def body(i):
        try:
            barrier.wait()
            work(i)
        except Exception as e:  # noqa: BLE001 - reported below
            errors.append(e)

    threads = [threading.Thread(target=body, args=(i,)) for i in range(n)]
    start = time.perf_counter()
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    if errors:
        raise errors[0]
    return time.perf_counter() - start


class Session:
    """A database session with its own thread, so one script can show two sessions step by step."""

    def __init__(self, name, level="REPEATABLE READ"):
        self.name, self.c, self.pending = name, connect(level), None

    def start(self, sql, *args):
        """Send a statement; wait briefly. Returns its result, or 'WAITS' if a lock blocks it."""
        box = {}

        def body():
            try:
                box["r"] = q(self.c, sql, *args)
            except pymysql.err.MySQLError as e:
                box["e"] = e

        t = threading.Thread(target=body)
        t.start()
        t.join(0.4)
        self.pending = (t, box)
        return "WAITS" if t.is_alive() else self.finish()

    def finish(self):
        """Result of the statement sent last (waits for it). An error is returned, not raised."""
        t, box = self.pending
        t.join()
        return box.get("e", box.get("r"))


def is_error(result, code=None):
    return isinstance(result, pymysql.err.MySQLError) and (code is None or result.args[0] == code)
