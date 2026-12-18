"""T04 + T07: the crash test. Does an order survive kill -9 after COMMIT returned OK?

For innodb_flush_log_at_trx_commit = 1, 2 and 0: 8 workers insert orders on a private server
(ops/lab.sh, name "crash", port 3318); a ninth session leaves a big UPDATE uncommitted; kill -9;
restart; then compare the orders the clients were told are saved with the orders that are there.
Never uses your real server. Run with the kit's Python (needs pymysql).

kill -9 kills MySQL, not the operating system: what level 2 can lose in a power cut does not show.
"""
import os
import subprocess
import sys
import threading
import time

import pymysql

HERE = os.path.dirname(os.path.abspath(__file__))
SOCK = os.path.join(os.environ.get("LAB_HOME", os.path.expanduser("~/vendora-lab")), "crash", "mysql.sock")
WORKERS, SECONDS, ROUNDS = 8, 3, 2


def lab(*args):
    subprocess.run(["bash", os.path.join(HERE, "lab.sh"), *args], check=True, stdout=subprocess.DEVNULL)


def connect(db="crash"):
    return pymysql.connect(unix_socket=SOCK, user="root", database=db, autocommit=True)


def ask(sql):
    c = connect()
    with c.cursor() as cur:
        cur.execute(sql)
        rows = cur.fetchall()
    c.close()
    return rows


def one_round(level, n):
    c = connect()
    with c.cursor() as cur:
        cur.execute(f"SET GLOBAL innodb_flush_log_at_trx_commit = {level}")
    c.close()
    acknowledged = [0] * WORKERS
    tag = f"{level}-{n}"

    def work(i):
        c = connect()
        try:
            with c.cursor() as cur:
                while True:
                    cur.execute("INSERT INTO orders (tag, worker, seq) VALUES (%s, %s, %s)", (tag, i, acknowledged[i] + 1))
                    acknowledged[i] += 1  # only after COMMIT returned OK
        except (pymysql.err.MySQLError, OSError):
            pass  # the server is gone

    threads = [threading.Thread(target=work, args=(i,)) for i in range(WORKERS)]
    for t in threads:
        t.start()
    time.sleep(SECONDS / 2)
    open_tx = connect()
    with open_tx.cursor() as cur:
        cur.execute("START TRANSACTION")
        changed = cur.execute("UPDATE stock SET qty = 0")
    time.sleep(SECONDS / 2)
    lab("kill", "crash")
    for t in threads:
        t.join()
    lab("start", "crash")
    kept = {w: (m, k) for w, m, k in ask(f"SELECT worker, MAX(seq), COUNT(*) FROM orders WHERE tag = '{tag}' GROUP BY worker")}
    lost = sum(max(0, acknowledged[i] - kept.get(i, (0, 0))[0]) for i in range(WORKERS))
    holes = sum(m != k for m, k in kept.values())
    undone = ask("SELECT COUNT(*) FROM stock WHERE qty = 100")[0][0] == changed
    return sum(acknowledged), lost, holes, changed, undone


lab("destroy", "crash")
lab("start", "crash", "3318")
bad = False
try:
    c = connect("mysql")
    with c.cursor() as cur:
        cur.execute("CREATE DATABASE crash")
        cur.execute("CREATE TABLE crash.orders (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, tag VARCHAR(10), worker INT, seq INT, KEY (tag, worker, seq))")
        cur.execute("CREATE TABLE crash.stock (id INT PRIMARY KEY, qty INT NOT NULL)")
        cur.execute("SET SESSION cte_max_recursion_depth = 200000")
        cur.execute("INSERT INTO crash.stock WITH RECURSIVE n AS (SELECT 1 i UNION ALL SELECT i + 1 FROM n WHERE i < 100000) SELECT i, 100 FROM n")
        # only the redo log setting is under test, so the binlog is not forced to disk here
        cur.execute("SET PERSIST sync_binlog = 0")
        cur.execute("SELECT VERSION()")
        print(f"MySQL {cur.fetchone()[0]}: {WORKERS} workers, kill -9 after {SECONDS} s, {ROUNDS} rounds each\n")
    c.close()
    print(f"{'flush_log_at_trx_commit':<25}{'acknowledged':>13}{'lost':>6}{'orders/s':>10}   uncommitted UPDATE")
    for level in (1, 2, 0):
        rounds = [one_round(level, n) for n in range(ROUNDS)]
        total, lost = sum(r[0] for r in rounds), sum(r[1] for r in rounds)
        undone = all(r[4] for r in rounds)
        print(f"{level:<25}{total:>13}{lost:>6}{total / SECONDS / ROUNDS:>10.0f}   "
              + (f"all {rounds[0][3]} rows undone" if undone else "NOT undone"))
        bad |= not undone or (level == 1 and lost > 0) or any(r[2] for r in rounds)
finally:
    lab("destroy", "crash")
print("\nPASS: level 1 lost nothing and every uncommitted change was undone" if not bad else "\nFAIL")
sys.exit(bad)
