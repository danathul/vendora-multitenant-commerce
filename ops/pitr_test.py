"""T07: point-in-time recovery, end to end, on the private server of ops/lab.sh ("main").

  1. full backup while 4 workers keep placing orders (is anybody blocked?)
  2. more orders, then a mistake: UPDATE products SET price = 0 for a whole store
  3. more orders after the mistake: these must not be lost
  4. find the mistake in the binlog, restore to just before it on a second server ("pitr")
  5. copy the good prices back to the live server

Before running: ops/lab.sh start && ops/lab.sh load. Uses its own BACKUP_DIR and backup login under
LAB_HOME. Takes several minutes on the lab dataset. Exit code 1 if anything does not match.
"""
import os
import re
import subprocess
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "concurrency"))
from db import connect, insert_order, one, q, setup  # noqa: E402

LAB = os.environ.get("LAB_HOME", os.path.expanduser("~/vendora-lab"))
ENV = os.environ | {"BACKUP_DIR": f"{LAB}/backups", "BACKUP_CNF": f"{LAB}/backup.cnf", "LAB_HOME": LAB}
BAD_STORE = 2
failed = False


def sh(script, *args, show=True):
    r = subprocess.run(["bash", os.path.join(HERE, script), *args], env=ENV, text=True, capture_output=True)
    if show:
        print("".join(f"    {line}\n" for line in r.stdout.splitlines()), end="")
    if r.returncode:
        sys.exit(f"{script} failed:\n{r.stdout}{r.stderr}")
    return r.stdout


def check(ok, text):
    global failed
    failed |= not ok
    print(f"  {'PASS' if ok else 'FAIL'}  {text}")


def mysql(name, sql):
    sock = f"{LAB}/{name}/mysql.sock"
    out = subprocess.run(["mysql", "--no-defaults", "-N", "-uroot", "-S", sock, "shopdb", "-e", sql],
                         check=True, text=True, capture_output=True).stdout
    return out.strip()


PRICES = f"SELECT COUNT(*), SUM(price), SUM(CRC32(CONCAT(id, ':', price))) FROM products WHERE store_id = {BAD_STORE}"
ORDERS = "SELECT COUNT(*), MAX(id), SUM(total) FROM orders"

if not os.path.exists(ENV["BACKUP_CNF"]):
    sh("backup/create-user.sh", "127.0.0.1", "3316", "--no-defaults", "-uroot", "-S", f"{LAB}/main/mysql.sock", show=False)
live = connect()
who, products = setup([10_000_000] * 4)


def place_orders(n, stop=None):
    """n orders one after the other, or until stop is set. Returns the slowest one in ms."""
    c, slowest = connect(), 0
    i = 0
    while (i < n) if stop is None else not stop.is_set():
        t = time.perf_counter()
        q(c, "START TRANSACTION")
        q(c, "UPDATE products SET stock_qty = stock_qty - 1 WHERE id = %s", products[i % 4])
        insert_order(c, who, [products[i % 4]])
        q(c, "COMMIT")
        slowest = max(slowest, (time.perf_counter() - t) * 1000)
        i += 1
        time.sleep(0.01)
    c.close()
    return i, slowest


print("1. Full backup while orders keep coming")
stop, results = threading.Event(), []
threads = [threading.Thread(target=lambda: results.append(place_orders(0, stop))) for _ in range(4)]
for t in threads:
    t.start()
sh("backup/full.sh")
stop.set()
for t in threads:
    t.join()
print(f"    {sum(r[0] for r in results)} orders were placed during the backup; the slowest took {max(r[1] for r in results):.0f} ms")

print("2. More orders, then the mistake")
place_orders(200)
good_prices, good_orders = mysql("main", PRICES), mysql("main", ORDERS)
sh("backup/binlog.sh")
n = q(live, "UPDATE products SET price = 0 WHERE store_id = %s", BAD_STORE)
print(f"    UPDATE products SET price = 0 WHERE store_id = {BAD_STORE}: {n} products now cost 0.00")

print("3. The shop keeps selling after the mistake")
place_orders(100)
sh("backup/binlog.sh")
later_orders = mysql("main", ORDERS)

print("4. Find it, and restore to just before it on a second server")
begin = time.time()
newest = sorted(f for f in os.listdir(f"{LAB}/backups/binlog") if re.search(r"\.\d+$", f))[-1]
found = sh("backup/find-change.sh", "products", newest)
position = found.splitlines()[1].split()[0]
sh("lab.sh", "destroy", "pitr", show=False)
sh("lab.sh", "start", "pitr", "3319", show=False)
cnf = f"{LAB}/pitr.cnf"
with open(cnf, "w") as f:
    f.write(f"[client]\nuser=root\nsocket={LAB}/pitr/mysql.sock\n")
mysql_args = ["mysql", f"--defaults-extra-file={cnf}", "-e",
              "SET GLOBAL innodb_flush_log_at_trx_commit = 0, GLOBAL sync_binlog = 0"]
subprocess.run(mysql_args, check=True)
sh("backup/restore.sh", cnf, "--before", position)
check(mysql("pitr", PRICES) == good_prices, "restored prices = prices before the mistake")
check(mysql("pitr", ORDERS) == good_orders, "restored orders = every order up to the mistake (count, last id, total)")

print("5. Repair the live server with the restored prices")
pairs = [line.split("\t") for line in
         mysql("pitr", f"SELECT id, price FROM products WHERE store_id = {BAD_STORE}").splitlines()]
q(live, "START TRANSACTION")
with live.cursor() as cur:
    # only rows that still have the wrong price: a merchant may have corrected one by hand
    cur.executemany("UPDATE products SET price = %s WHERE id = %s AND price = 0", [(p, i) for i, p in pairs])
q(live, "COMMIT")
check(mysql("main", PRICES) == good_prices, "live prices are correct again")
check(mysql("main", ORDERS) == later_orders, "no order placed after the mistake was lost")
print(f"    from finding the mistake to repaired: {time.time() - begin:.0f} s")
sh("lab.sh", "destroy", "pitr", show=False)
print("\nFAIL" if failed else "\nPASS")
sys.exit(failed)
