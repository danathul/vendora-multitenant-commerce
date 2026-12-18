"""T05: make checkout and cancel deadlock with two sessions, then show that a fixed order cannot.

Saves the "LATEST DETECTED DEADLOCK" part of SHOW ENGINE INNODB STATUS to the file given as the
first argument (default: print it only).
"""
import sys

from db import DEADLOCK, Session, connect, is_error, q, setup

TAKE = "UPDATE products SET stock_qty = stock_qty - 1 WHERE id = %s AND stock_qty >= 1"
GIVE = "UPDATE products SET stock_qty = stock_qty + 1 WHERE id = %s"


def play(cancel_order):
    _, [p1, p2] = setup([10, 10])
    ids = {"low": p1, "high": p2}
    checkout, cancel = Session("checkout"), Session("cancel  ")
    plan = [
        (checkout, TAKE, "low"),
        (cancel, GIVE, cancel_order[0]),
        (checkout, TAKE, "high"),
        (cancel, GIVE, cancel_order[1]),
    ]
    for s in (checkout, cancel):
        q(s.c, "START TRANSACTION")
    victims, waiting = [], set()
    for s, sql, which in plan:
        if s in waiting:  # its previous statement still waits; with one order this resolves itself
            q(checkout.c, "COMMIT")
            print("    checkout: COMMIT, releases its locks")
            print(f"    {s.name}: continues  -> {s.finish()} row")
            waiting.discard(s)
        r = s.start(sql, ids[which])
        if isinstance(r, str):
            waiting.add(s)
        print(f"    {s.name}: UPDATE product {which:<4} -> "
              + ("WAITS" if isinstance(r, str) else f"ERROR {r.args[0]}: {r.args[1]}" if is_error(r) else "ok"))
        if is_error(r, DEADLOCK):
            victims.append(s.name.strip())
    for s in (checkout, cancel):
        r = s.finish()
        if is_error(r, DEADLOCK):
            if s.name.strip() not in victims:
                victims.append(s.name.strip())
                print(f"    {s.name}: its waiting UPDATE -> ERROR {r.args[0]}")
        q(s.c, "COMMIT")
        s.c.close()
    print(f"    deadlocks: {len(victims)}" + (f" (victim: {victims[0]})" if victims else ""))
    return len(victims)


print("Any order: checkout locks low then high, cancel locks high then low")
before = play(("high", "low"))
status = q(connect(), "SHOW ENGINE INNODB STATUS")[0][2]
part = status[status.index("LATEST DETECTED DEADLOCK"):]
part = part[:part.index("\nTRANSACTIONS\n")].rsplit("\n", 1)[0]
if len(sys.argv) > 1:
    with open(sys.argv[1], "w", encoding="utf-8", newline="\n") as f:
        f.write(part + "\n")
    print(f"    InnoDB's report saved to {sys.argv[1]}")
else:
    print(part)
print("\nFixed order: both lock the lower product id first")
after = play(("low", "high"))
ok = before == 1 and after == 0
print("\n" + ("PASS: the order alone removed the deadlock" if ok else "FAIL"))
sys.exit(0 if ok else 1)
