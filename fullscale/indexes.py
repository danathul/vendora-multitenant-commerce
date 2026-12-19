"""T02: create the indexes of sql/t02_indexes.sql one at a time and measure each one.

    python fullscale/indexes.py        # -> docs/results/T02-indexes.txt and T02-plans.txt

For every index: the queries it is for, before and after (median of 3 runs, rows examined, plan),
the time to build it and its size. Indexes that exist already are skipped. Takes a while on the full dataset.
"""
import re
import time

from common import NOW, Report, connect, index_mb, measure, ms, one, plan, q, server_line
import os

c = connect()
out, plans = Report("T02-indexes.txt"), Report("T02-plans.txt")
out(server_line(c))

# Real values. Store 1 is the biggest store; store 100 stands for the many small ones.
session = one(c, "SELECT session_id FROM events WHERE id = 12345")
customer = one(c, "SELECT customer_id FROM orders WHERE id = 1000000")
city = one(c, "SELECT shipping_city FROM orders WHERE store_id = 1 AND shipping_city IS NOT NULL LIMIT 1").replace("'", "''")
orders = "SELECT id, order_number, status, total, created_at FROM orders"
days = f"DATE_SUB({NOW}, INTERVAL %d DAY)"
QUERIES = {
    "events_for_session": f"SELECT id, event_type, product_id, occurred_at FROM events WHERE session_id = '{session}' ORDER BY occurred_at",
    "events_by_type_store": f"SELECT event_type, COUNT(*) FROM events WHERE store_id = 1 AND occurred_at >= {days % 7} GROUP BY event_type",
    "abandoned_checkouts": f"SELECT COUNT(*) FROM events e WHERE e.store_id = 1 AND e.event_type = 'checkout_started' AND e.occurred_at >= {days % 7}"
                           # Check recent partitions first. Keep older matches valid across month boundaries.
                           " AND NOT EXISTS (SELECT 1 FROM events x WHERE x.session_id = e.session_id AND x.event_type = 'order_placed' AND x.occurred_at >= '2026-09-01')"
                           " AND NOT EXISTS (SELECT 1 FROM events x WHERE x.session_id = e.session_id AND x.event_type = 'order_placed' AND x.occurred_at < '2026-09-01')",
    "product_view_funnel": "SELECT COUNT(DISTINCT session_id) FROM events WHERE product_id = 1 AND event_type = 'product_view'",
    "order_by_number": f"{orders} WHERE order_number = 'S001-00000001'",
    "recent_orders_store": f"{orders} WHERE store_id = 1 ORDER BY created_at DESC LIMIT 20",
    "store_dashboard_kpis": f"SELECT COUNT(*), SUM(total), AVG(total) FROM orders WHERE store_id = 1 AND created_at >= {days % 30}",
    "top_products_store": "SELECT p.id, p.title, SUM(oi.quantity) AS qty FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN products p ON p.id = oi.product_id"
                          f" WHERE o.store_id = 1 AND o.created_at >= {days % 30} GROUP BY p.id, p.title ORDER BY qty DESC LIMIT 10",
    "store_orders_by_status": f"{orders} WHERE store_id = 1 AND status = 'pending' AND created_at >= {days % 60} ORDER BY created_at DESC LIMIT 50",
    "order_search_by_city": f"{orders} WHERE store_id = 1 AND shipping_city = '{city}' ORDER BY created_at DESC LIMIT 50",
    "daily_revenue_platform": f"SELECT DATE(created_at) AS d, COUNT(*), SUM(total) FROM orders WHERE created_at >= {days % 30}"
                              " AND status IN ('paid','fulfilled','shipped','delivered') GROUP BY d ORDER BY d",
    "customer_search_lastname": "SELECT id, email, first_name, last_name FROM customers WHERE store_id = 1 AND last_name LIKE 'Smi%' LIMIT 20",
    # the kit's version reads payments.store_id, a column that does not exist (error 1054)
    "refunds_report (tenant_id)": f"SELECT tenant_id, COUNT(*) AS n, SUM(amount) AS refunded FROM payments WHERE status = 'refunded' AND created_at >= {days % 90}"
                                  " GROUP BY tenant_id ORDER BY refunded DESC LIMIT 20",
    "customer_order_history": f"{orders} WHERE customer_id = {customer} ORDER BY created_at DESC LIMIT 20",
    "app: merchant orders page": "SELECT * FROM orders WHERE store_id = 1 AND tenant_id = (SELECT tenant_id FROM stores WHERE id = 1) ORDER BY created_at DESC, id DESC LIMIT 50",
}
FOR = {
    "idx_events_session": ["events_for_session"],
    "idx_events_store_time": ["events_by_type_store", "abandoned_checkouts"],
    "idx_events_product": ["product_view_funnel"],
    "uq_orders_number": ["order_by_number"],
    "idx_orders_store_created": ["recent_orders_store", "store_dashboard_kpis", "top_products_store", "app: merchant orders page"],
    "idx_orders_store_city": ["order_search_by_city"],
    "idx_orders_created": ["daily_revenue_platform"],
    "idx_customers_store_lastname": ["customer_search_lastname"],
    "idx_payments_status_created": ["refunds_report (tenant_id)"],
}
ddl_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "sql", "t02_indexes.sql")
DDL = re.findall(r"^CREATE (?:UNIQUE )?INDEX (\w+)\s+ON (\w+) \(.*\);", open(ddl_file).read(), re.M)
statements = {m.split()[2 if m.startswith("CREATE INDEX") else 3]: m for m in re.findall(r"^(CREATE (?:UNIQUE )?INDEX .*);", open(ddl_file).read(), re.M)}


def step(name, table, ddl, names):
    if q(c, "SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = %s AND index_name = %s LIMIT 1", table, name):
        out(f"\n{name}: exists already, skipped")
        return
    before = {n: (measure(c, QUERIES[n]), plan(c, QUERIES[n])) for n in names}
    t = time.perf_counter()
    q(c, ddl)
    built = time.perf_counter() - t
    q(c, f"ANALYZE TABLE {table}")
    out(f"\n{ddl}\n  built in {built:.0f} s, {index_mb(c, table, name):,.0f} MB")
    for n in names:
        (b, bx), bp = before[n]
        (a, ax), ap = measure(c, QUERIES[n]), plan(c, QUERIES[n])
        out(f"  {n:<28} {ms(b):>9} ms -> {ms(a):>8} ms   rows examined {'stopped' if bx is None else f'{bx:,}':>12} -> {'stopped' if ax is None else f'{ax:,}':>9}")
        plans(f"=== {n}   ({name})\n{QUERIES[n]}\n--- before: {ms(b)} ms\n{bp}--- after: {ms(a)} ms\n{ap}")


for name, table in DDL:
    step(name, table, statements[name], FOR[name])

out("\nCandidates that we did NOT keep:")
step("idx_orders_store_status", "orders", "CREATE INDEX idx_orders_store_status ON orders (store_id, status, created_at)", ["store_orders_by_status"])
q(c, "DROP INDEX idx_orders_store_status ON orders")
step("idx_orders_customer_created", "orders", "CREATE INDEX idx_orders_customer_created ON orders (customer_id, created_at)", ["customer_order_history"])
# MySQL dropped its own foreign key index when the candidate replaced it: put it back first
q(c, "ALTER TABLE orders ADD INDEX fk_orders_customer (customer_id), DROP INDEX idx_orders_customer_created")

out("\nFULLTEXT for the shop's search")
for label, sql in [("LIKE '%lamp%'", "SELECT id, title FROM products WHERE title LIKE '%lamp%' LIMIT 100"),]:
    v, x = measure(c, sql)
    out(f"  {label:<40} {ms(v):>9} ms   rows examined {x:,}")
t = time.perf_counter()
q(c, "CREATE FULLTEXT INDEX ft_products_title ON products (title)")
out(f"  built in {time.perf_counter() - t:.0f} s")
v, x = measure(c, "SELECT id, title FROM products WHERE MATCH(title) AGAINST('+lamp*' IN BOOLEAN MODE) LIMIT 100")
out(f"  {'MATCH ... AGAINST (+lamp*)':<40} {ms(v):>9} ms   rows examined {x:,}")
