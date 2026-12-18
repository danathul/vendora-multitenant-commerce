"""T02: which indexes are unused or redundant, and is it safe to drop the redundant one?

    python fullscale/audit.py          # run it right after fullscale/workload.py after
"""
from common import DB, Report, connect, index_mb, measure, ms, plan, q, server_line

c = connect()
out = Report("T02-audit.txt")
out(server_line(c))
out("\nUnused since the server started (sys.schema_unused_indexes)")
for t, i in q(c, "SELECT object_name, index_name FROM sys.schema_unused_indexes WHERE object_schema = %s", DB):
    out(f"  {t}.{i}")
out("\nRedundant (sys.schema_redundant_indexes)")
for t, r, rc, d, dc in q(c, "SELECT table_name, redundant_index_name, redundant_index_columns, dominant_index_name, dominant_index_columns"
                            " FROM sys.schema_redundant_indexes WHERE table_schema = %s", DB):
    out(f"  {t}.{r} ({rc}) is covered by {d} ({dc}): {index_mb(c, t, r):,.0f} MB")

# MySQL dropped fk_orders_store by itself when a longer index took over. Put it back to see if anything misses it.
if not q(c, "SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND index_name = 'fk_orders_store' LIMIT 1"):
    q(c, "CREATE INDEX fk_orders_store ON orders (store_id)")
    out("\nfk_orders_store (store_id), created again for this test: VISIBLE -> INVISIBLE -> DROP")
    checks = {
        "orders of store 1, newest first": "SELECT id, total FROM orders WHERE store_id = 1 ORDER BY created_at DESC, id DESC LIMIT 50",
        "orders of store 100, newest first": "SELECT id, total FROM orders WHERE store_id = 100 ORDER BY created_at DESC, id DESC LIMIT 50",
        "count of store 1": "SELECT COUNT(*) FROM orders WHERE store_id = 1",
        "join from stores": "SELECT s.id, COUNT(*) FROM stores s JOIN orders o ON o.store_id = s.id WHERE s.tenant_id = 1 GROUP BY s.id",
    }
    seen = {}
    for state in ("VISIBLE", "INVISIBLE"):
        q(c, f"ALTER TABLE orders ALTER INDEX fk_orders_store {state}")
        for n, sql in checks.items():
            seen.setdefault(n, []).append((measure(c, sql)[0], "fk_orders_store" in plan(c, sql)))
    for n, ((v, used), (iv, _)) in seen.items():
        out(f"  {n:<36} {ms(v):>8} ms{' (used it)' if used else '          '} -> {ms(iv):>8} ms")
    q(c, "ALTER TABLE orders DROP INDEX fk_orders_store")
    out("  dropped; the foreign key now uses another index that starts with store_id")
