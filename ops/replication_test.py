"""T08 (optional extra): replication and failover on two private servers of ops/lab.sh.

    python ops/replication_test.py        # servers "primary" (3321) and "replica" (3322), then deleted

  1. a replica follows the primary with GTIDs; rows arrive; the replica refuses writes
  2. stale reads: how long after a COMMIT does the replica show the order?
  3. failover: kill -9 the primary under load, promote the replica, count the acknowledged orders
     that are missing. Once asynchronous, once semi-synchronous.

Never uses your real server. Run with the kit's Python (needs pymysql). About one minute.
"""
import os
import secrets
import statistics
import subprocess
import sys
import threading
import time

import pymysql

HERE = os.path.dirname(os.path.abspath(__file__))
LAB = os.environ.get("LAB_HOME", os.path.expanduser("~/vendora-lab"))
PORTS = {"primary": "3321", "replica": "3322"}
REPL_PASSWORD = secrets.token_urlsafe(18)  # only for these two throwaway servers
failed = False


def lab(*args):
    subprocess.run(["bash", os.path.join(HERE, "lab.sh"), *args], check=True, stdout=subprocess.DEVNULL)


def connect(name):
    return pymysql.connect(unix_socket=f"{LAB}/{name}/mysql.sock", user="root", autocommit=True)


def run(c, sql, *args):
    with c.cursor() as cur:
        n = cur.execute(sql, args or None)
        return cur.fetchall() if cur.description else n


def check(ok, text):
    global failed
    failed |= not ok
    print(f"  {'PASS' if ok else 'FAIL'}  {text}", flush=True)


def start_pair(semi_sync):
    for name, port in PORTS.items():
        lab("destroy", name)
        lab("start", name, port)
        c = connect(name)
        # GTIDs can only be switched on one step at a time
        run(c, "SET PERSIST enforce_gtid_consistency = ON")
        for mode in ("OFF_PERMISSIVE", "ON_PERMISSIVE", "ON"):
            run(c, f"SET PERSIST gtid_mode = {mode}")
        if semi_sync:
            kind = "source" if name == "primary" else "replica"
            run(c, f"INSTALL PLUGIN rpl_semi_sync_{kind} SONAME 'semisync_{kind}.so'")
            run(c, f"SET GLOBAL rpl_semi_sync_{kind}_enabled = ON")
            if kind == "source":
                # do not fall back to asynchronous during the test
                run(c, "SET GLOBAL rpl_semi_sync_source_timeout = 60000")
        c.close()
    p, r = connect("primary"), connect("replica")
    run(p, "CREATE USER 'repl'@'127.0.0.1' IDENTIFIED BY %s", REPL_PASSWORD)
    run(p, "GRANT REPLICATION SLAVE ON *.* TO 'repl'@'127.0.0.1'")
    run(r, "CHANGE REPLICATION SOURCE TO SOURCE_HOST = '127.0.0.1', SOURCE_PORT = 3321, SOURCE_USER = 'repl',"
           " SOURCE_PASSWORD = %s, SOURCE_AUTO_POSITION = 1, GET_SOURCE_PUBLIC_KEY = 1", REPL_PASSWORD)
    run(r, "START REPLICA")
    run(r, "SET GLOBAL super_read_only = ON")
    run(p, "CREATE DATABASE shop")
    run(p, "CREATE TABLE shop.orders (id BIGINT AUTO_INCREMENT PRIMARY KEY, worker INT, seq INT, KEY (worker, seq))")
    catch_up(p, r)
    return p, r


def catch_up(p, r):
    """Wait until the replica has applied everything the primary has committed."""
    gtids = run(p, "SELECT @@gtid_executed")[0][0]
    if run(r, "SELECT WAIT_FOR_EXECUTED_GTID_SET(%s, 30)", gtids)[0][0]:
        error = run(r, "SELECT last_error_message FROM performance_schema.replication_connection_status")
        sys.exit(f"the replica does not follow: {error}")


def failover():
    """Orders on 8 connections, kill -9, promote. Returns (acknowledged, missing, seconds to promote)."""
    done = [0] * 8

    def work(i):
        c = connect("primary")
        try:
            while True:
                run(c, "INSERT INTO shop.orders (worker, seq) VALUES (%s, %s)", i, done[i] + 1)
                done[i] += 1  # only after COMMIT returned OK
        except (pymysql.err.MySQLError, OSError):
            pass

    threads = [threading.Thread(target=work, args=(i,)) for i in range(8)]
    for t in threads:
        t.start()
    time.sleep(4)
    lab("kill", "primary")
    begin = time.perf_counter()
    for t in threads:
        t.join()
    r = connect("replica")
    run(r, "STOP REPLICA IO_THREAD")
    # what has arrived must be applied before the replica takes over
    arrived = run(r, "SELECT received_transaction_set FROM performance_schema.replication_connection_status")[0][0]
    run(r, "SELECT WAIT_FOR_EXECUTED_GTID_SET(%s, 60)", arrived.replace("\n", ""))
    run(r, "STOP REPLICA")
    run(r, "RESET REPLICA ALL")
    run(r, "SET GLOBAL super_read_only = OFF")
    run(r, "SET GLOBAL read_only = OFF")
    if run(r, "SELECT COUNT(*) FROM information_schema.plugins WHERE plugin_name = 'rpl_semi_sync_replica'")[0][0]:
        run(r, "SET GLOBAL rpl_semi_sync_replica_enabled = OFF")
    took = time.perf_counter() - begin
    kept = dict(run(r, "SELECT worker, MAX(seq) FROM shop.orders GROUP BY worker"))
    missing = sum(max(0, n - kept.get(i, 0)) for i, n in enumerate(done))
    run(r, "INSERT INTO shop.orders (worker, seq) VALUES (99, 1)")  # the new primary takes orders
    return sum(done), missing, took


try:
    print("1. Asynchronous replication")
    p, r = start_pair(semi_sync=False)
    run(p, "INSERT INTO shop.orders (worker, seq) VALUES (0, 0)")
    catch_up(p, r)
    check(run(r, "SELECT COUNT(*) FROM shop.orders")[0][0] == 1, "a new order reaches the replica")
    try:
        run(r, "INSERT INTO shop.orders (worker, seq) VALUES (0, 0)")
        check(False, "the replica refuses writes")
    except pymysql.err.OperationalError as e:
        check(e.args[0] == 1290, "the replica refuses writes (error 1290, super_read_only)")

    print("2. Read your own write on the replica")
    stale, lag = 0, []
    for i in range(200):
        run(p, "INSERT INTO shop.orders (worker, seq) VALUES (50, %s)", i)
        t, first = time.perf_counter(), True
        while not run(r, "SELECT 1 FROM shop.orders WHERE worker = 50 AND seq = %s", i):
            stale, first = stale + first, False
        lag.append((time.perf_counter() - t) * 1000)
    print(f"  {stale} of 200 reads right after COMMIT did not find the order; it appeared after "
          f"{statistics.median(lag):.1f} ms (median), {max(lag):.1f} ms (longest)")

    print("3. Failover: kill -9 the primary, promote the replica")
    for semi in (False, True):
        if semi:
            p, r = start_pair(semi_sync=True)
            on = run(p, "SHOW STATUS LIKE 'Rpl_semi_sync_source_status'")[0][1]
            check(on == "ON", "semi-synchronous replication is on")
        n, missing, took = failover()
        print(f"  {'semi-synchronous' if semi else 'asynchronous':<17} {n:>7,} orders acknowledged ({n / 4:,.0f}/s), "
              f"{missing} missing on the new primary, promoted in {took:.1f} s")
        if semi:
            check(missing == 0, "semi-synchronous: no acknowledged order was lost")
finally:
    for name in PORTS:
        lab("destroy", name)
print("\nFAIL" if failed else "\nPASS")
sys.exit(failed)
