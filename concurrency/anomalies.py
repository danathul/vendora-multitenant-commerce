"""T04: reproduce two write anomalies (and one read anomaly) on shopdb, at every isolation level.

  1. Lost update: the old merchant "Save" wrote the stock it had read; a sale in between vanished.
  2. Write skew:  "mark delivered" sent twice; both requests see no payment, both insert one.
  3. Read skew:   an export reads an order's total, then its items, while the order changes.

Then the same two write cases with the statements the app uses. Exit code 1 if a fix fails.
"""
import sys

from db import DEADLOCK, TIMEOUT, Session, connect, insert_order, is_error, one, q, setup

LEVELS = ["READ UNCOMMITTED", "READ COMMITTED", "REPEATABLE READ", "SERIALIZABLE"]
admin = connect()
failed = []


def step(s, sql, *args, show=None, log=True):
    r = s.start(sql, *args)
    if log:
        text = "WAITS for a lock" if isinstance(r, str) else f"ERROR {r.args[0]}" if is_error(r) else show(r) if show else "ok"
        print(f"    {s.name}: {sql % args if args else sql}  -> {text}")
    return r


def close(*sessions):
    """Finish what waits, roll back losers, commit the rest. Returns the error codes."""
    codes = []
    for s in sessions:
        r = s.finish()
        if is_error(r):
            codes.append(r.args[0])
            q(s.c, "ROLLBACK")
        else:
            q(s.c, "COMMIT")
    for s in sessions:
        s.c.close()
    return codes


def lost_update(level, log):
    who, [p] = setup([74])
    a, b = Session("A", level), Session("B", level)
    for s in (a, b):
        step(s, "START TRANSACTION", log=False)
    read = "SELECT stock_qty FROM products WHERE id = %s"
    sa = step(a, read, p, show=lambda r: r[0][0], log=log)[0][0]
    sb = step(b, read, p, show=lambda r: r[0][0], log=log)[0][0]
    write = "UPDATE products SET stock_qty = %s WHERE id = %s"
    ra = step(a, write, sa - 3, p, log=log)
    if isinstance(ra, str):  # SERIALIZABLE: A waits for B's read lock; B's write closes the circle
        step(b, write, sb - 2, p, log=log)
        codes = close(a, b)
    else:
        q(a.c, "COMMIT")
        step(b, write, sb - 2, p, log=log)
        codes = close(b)
        a.c.close()
    return one(admin, read, p), codes


def write_skew(level, log):
    who, [p] = setup([10])
    order = insert_order(admin, who, [p], "shipped")
    a, b = Session("A", level), Session("B", level)
    for s in (a, b):
        step(s, "START TRANSACTION", log=False)
    read = "SELECT COUNT(*) FROM payments WHERE order_id = %s AND status = 'captured'"
    pay = ("INSERT INTO payments (tenant_id, order_id, provider, status, amount, currency, created_at)"
           " VALUES (%s, %s, 'cod', 'captured', 10, 'USD', UTC_TIMESTAMP())")
    for s in (a, b):
        step(s, read, order, show=lambda r: f"{r[0][0]} payments", log=log)
    for s in (a, b):
        step(s, pay, who[0], order, log=log)
    codes = close(a, b)
    return one(admin, read, order), codes


def read_skew(level):
    who, products = setup([10, 10])
    order = insert_order(admin, who, products[:1])
    r, w = Session("export", level), Session("writer")
    step(r, "START TRANSACTION", log=False)
    total = step(r, "SELECT total FROM orders WHERE id = %s", order, log=False)[0][0]
    q(w.c, "START TRANSACTION")
    waits = w.start("UPDATE orders SET total = 20, subtotal = 20, item_count = 2 WHERE id = %s", order) == "WAITS"

    def second_item():
        q(w.c, "INSERT INTO order_items (tenant_id, order_id, product_id, quantity, unit_price, line_total)"
               " VALUES (%s, %s, %s, 1, 10, 10)", who[0], order, products[1])

    if not waits:
        second_item()
        q(w.c, "COMMIT")
    items = step(r, "SELECT SUM(line_total) FROM order_items WHERE order_id = %s", order, log=False)[0][0]
    q(r.c, "COMMIT")
    if waits:  # the writer goes on now and finishes its change
        w.finish()
        second_item()
    close(w)
    r.c.close()
    return total, items, waits


def table(title, rows):
    print(f"\n{title}")
    for left, right in rows:
        print(f"  {left:<26}{right}")


def outcome(codes):
    names = {DEADLOCK: "one side got 1213 (deadlock), must retry", TIMEOUT: "one side got 1205 (timeout)"}
    return "  -- " + names.get(codes[0], f"error {codes[0]}") if codes else ""


print(f"MySQL {one(admin, 'SELECT VERSION()')}")
print("\n1. LOST UPDATE: stock 74, A sells 3, B sells 2. Correct result: 69")
print("  step by step at REPEATABLE READ (the default):")
lost_update("REPEATABLE READ", True)
rows = []
for level in LEVELS:
    stock, codes = lost_update(level, False)
    rows.append((level, f"stock = {stock}" + (outcome(codes) if codes else "  -- A's sale is LOST" if stock == 72 else "")))
table("  result per level", rows)

print("\n2. WRITE SKEW: one order, 'delivered' clicked twice. Rule: one captured payment per order")
print("  step by step at REPEATABLE READ:")
write_skew("REPEATABLE READ", True)
rows = []
for level in LEVELS:
    n, codes = write_skew(level, False)
    rows.append((level, f"{n} payment(s)" + (outcome(codes) if codes else "  -- customer CHARGED TWICE" if n == 2 else "")))
table("  result per level", rows)

rows = []
for level in LEVELS:
    total, items, waits = read_skew(level)
    rows.append((level, f"order total {total}, items sum {items}"
                 + ("  -- does not add up" if total != items else "  (the writer waits)" if waits else "")))
table("3. READ SKEW: an export reads the total, the order changes, it reads the items", rows)

print("\nTHE FIXES, at REPEATABLE READ")
# 1. let the database calculate
_, [p] = setup([74])
a, b = Session("A"), Session("B")
for s in (a, b):
    step(s, "START TRANSACTION", log=False)
sell = "UPDATE products SET stock_qty = stock_qty - %s WHERE id = %s AND stock_qty >= %s"
step(a, sell, 3, p, 3)
step(b, sell, 2, p, 2)
q(a.c, "COMMIT")
close(b)
stock = one(admin, "SELECT stock_qty FROM products WHERE id = %s", p)
print(f"  lost update: stock = {stock} {'PASS' if stock == 69 else 'FAIL'}")
failed += [] if stock == 69 else ["lost update"]
# 2. only one request can move the order from shipped to delivered; only that one pays
who, [p] = setup([10])
order = insert_order(admin, who, [p], "shipped")
a, b = Session("A"), Session("B")
for s in (a, b):
    step(s, "START TRANSACTION", log=False)
move = "UPDATE orders SET status = 'delivered' WHERE id = %s AND status = 'shipped'"
step(a, move, order, show=lambda n: f"{n} row: A inserts the payment")
step(b, move, order)
q(a.c, "INSERT INTO payments (tenant_id, order_id, provider, status, amount, currency, created_at)"
       " VALUES (%s, %s, 'cod', 'captured', 10, 'USD', UTC_TIMESTAMP())", who[0], order)
q(a.c, "COMMIT")
changed = b.finish()
print(f"    B, after A's COMMIT: {changed} rows changed, so B stops and inserts nothing")
close(b)
n = one(admin, "SELECT COUNT(*) FROM payments WHERE order_id = %s", order)
ok = n == 1 and changed == 0
print(f"  write skew: {n} payment {'PASS' if ok else 'FAIL'}")
failed += [] if ok else ["write skew"]
sys.exit(1 if failed else 0)
