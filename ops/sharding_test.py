"""T06 extra: sharding by tenant, on two private servers of ops/lab.sh.

    python ops/sharding_test.py      # reads shopdb of the test server "main" (3316); about one minute

  1. which rule spreads our uneven tenants best over 4 shards? (counted on the real data)
  2. two shards with a directory (tenant -> shard): one tenant's query goes to one server,
     a platform report asks both
  3. move a tenant to the other shard, check it, switch the directory

Copies the orders of a few tenants into servers "shard1" (3323) and "shard2" (3324), deleted at the end.
"""
import os
import re
import subprocess
import sys
import time

import pymysql

HERE = os.path.dirname(os.path.abspath(__file__))
LAB = os.environ.get("LAB_HOME", os.path.expanduser("~/vendora-lab"))
SHARDS = {"shard1": "3323", "shard2": "3324"}
failed = False


def lab(*args):
    subprocess.run(["bash", os.path.join(HERE, "lab.sh"), *args], check=True, stdout=subprocess.DEVNULL)


def connect(name, db=None):
    return pymysql.connect(unix_socket=f"{LAB}/{name}/mysql.sock", user="root", database=db, autocommit=True)


def q(c, sql, *args):
    with c.cursor() as cur:
        n = cur.execute(sql, args or None)
        return cur.fetchall() if cur.description else n


def check(ok, text):
    global failed
    failed |= not ok
    print(f"  {'PASS' if ok else 'FAIL'}  {text}", flush=True)


def copy(source, target, tenant):
    rows = q(source, "SELECT * FROM orders WHERE tenant_id = %s ORDER BY id", tenant)
    with target.cursor() as cur:
        marks = ", ".join(["%s"] * len(rows[0]))
        for i in range(0, len(rows), 2000):
            cur.executemany(f"INSERT INTO orders VALUES ({marks})", rows[i:i + 2000])
    return len(rows)


SUM = "SELECT COUNT(*), COALESCE(SUM(total), 0), COALESCE(SUM(CRC32(CONCAT_WS('|', id, status, total))), 0) FROM orders WHERE tenant_id = %s"

main = connect("main", "shopdb")
print("1. Orders per shard, 4 shards")
sizes = dict(q(main, "SELECT tenant_id, COUNT(*) FROM orders GROUP BY tenant_id"))
total = sum(sizes.values())
top = max(sizes)
rules = {
    "hash: tenant_id % 4": lambda t, load: t % 4,
    "range: 45 tenants each": lambda t, load: min(3, (t - 1) * 4 // top),
    "directory: big ones first": lambda t, load: load.index(min(load)),
}
for name, rule in rules.items():
    load = [0] * 4
    for t in sorted(sizes, key=sizes.get, reverse=True):
        load[rule(t, load)] += sizes[t]
    print(f"  {name:<28}" + "".join(f"{100 * n / total:>7.1f}%" for n in load)
          + f"   busiest shard: {max(load) * 4 / total:.2f} x the average")

try:
    print("2. Two shards and a directory")
    ddl = re.sub(r",\s*CONSTRAINT .*?\)\s*REFERENCES[^\n,]*", "", q(main, "SHOW CREATE TABLE orders")[0][1])
    shard = {}
    for i, (name, port) in enumerate(SHARDS.items(), 1):
        lab("destroy", name)
        lab("start", name, port)
        c = connect(name)
        # ids stay unique over all shards: shard 1 gives odd numbers, shard 2 even ones
        q(c, "SET PERSIST auto_increment_increment = 2")
        q(c, f"SET PERSIST auto_increment_offset = {i}")
        q(c, "CREATE DATABASE shop")
        shard[name] = connect(name, "shop")
        q(shard[name], ddl)
    middle = sorted(sizes, key=sizes.get)[len(sizes) // 2:][:6]
    directory = {t: list(SHARDS)[i % 2] for i, t in enumerate(middle)}
    for t, name in directory.items():
        copy(main, shard[name], t)
    for c in shard.values():
        q(c, "ANALYZE TABLE orders")
    check(all(q(shard[directory[t]], SUM, t) == q(main, SUM, t) for t in middle), f"{len(middle)} tenants, every order on its shard")

    marks = ",".join(map(str, middle))
    parts = [q(c, "SELECT COUNT(*), SUM(total) FROM orders")[0] for c in shard.values()]
    whole = q(main, f"SELECT COUNT(*), SUM(total) FROM orders WHERE tenant_id IN ({marks})")[0]
    check(tuple(map(sum, zip(*parts))) == whole, f"platform report: both shards asked, results added ({whole[0]:,} orders)")

    ids = []
    columns = ", ".join(r[0] for r in q(main, "SHOW COLUMNS FROM orders") if r[0] not in ("id", "order_number"))
    for c in shard.values():
        for _ in range(3):
            with c.cursor() as cur:
                cur.execute(f"INSERT INTO orders (order_number, {columns}) SELECT 'NEW-{len(ids)}', {columns} FROM orders LIMIT 1")
                ids.append(cur.lastrowid)
    check(len(set(ids)) == len(ids), f"new ids from both shards do not collide: {ids}")

    print("3. Move a tenant")
    t, old = middle[0], directory[middle[0]]
    new = next(n for n in SHARDS if n != old)
    begin = time.perf_counter()
    # the tenant's writes stop here; everybody else goes on
    n = copy(shard[old], shard[new], t)
    same = q(shard[old], SUM, t) == q(shard[new], SUM, t)
    check(same, f"tenant {t}: {n:,} orders copied, count, revenue and checksum are equal")
    if same:
        directory[t] = new
        q(shard[old], "DELETE FROM orders WHERE tenant_id = %s", t)
    print(f"  the tenant could not write for {time.perf_counter() - begin:.1f} s, the others were not affected")
    check(q(shard[old], "SELECT COUNT(*) FROM orders WHERE tenant_id = %s", t)[0][0] == 0 and q(shard[directory[t]], SUM, t)[0][0] == n,
          "the directory now leads to the new shard, the old one is empty")
finally:
    for name in SHARDS:
        lab("destroy", name)
print("\nFAIL" if failed else "\nPASS")
sys.exit(failed)
