"""T06: events before and after partitioning by month.

    python fullscale/partitioning.py          # needs sql/t02_indexes.sql; -> docs/results/T06-<db>.txt
    python fullscale/partitioning.py --drop   # also DROP the oldest month for real (test data only!)

Measures on the plain table, runs sql/t06_partition_events.sql, measures again.
"""
import os
import re
import subprocess
import sys
import time

from common import DB, HOST, NOW, PASSWORD, PORT, USER, Report, connect, measure, ms, one, q, server_line

c = connect()
out = Report(f"T06-{DB}.txt")
out(server_line(c))
if one(c, "SELECT COUNT(*) FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name = 'events' AND partition_name IS NOT NULL"):
    sys.exit("events is partitioned already")
session, day = q(c, "SELECT session_id, DATE(occurred_at) FROM events WHERE id = 12345")[0]
week = f"occurred_at >= DATE_SUB({NOW}, INTERVAL 7 DAY)"
QUERIES = {
    "all stores, last 7 days": f"SELECT event_type, COUNT(*) FROM events WHERE {week} GROUP BY event_type",
    "all stores, one month": "SELECT COUNT(DISTINCT session_id) FROM events WHERE occurred_at >= '2026-06-01' AND occurred_at < '2026-07-01'",
    "same month with a function": "SELECT COUNT(DISTINCT session_id) FROM events WHERE DATE_FORMAT(occurred_at, '%Y-%m') = '2026-06'",
    "store 1, last 7 days": f"SELECT event_type, COUNT(*) FROM events WHERE store_id = 1 AND {week} GROUP BY event_type",
    "one session, no date": f"SELECT id, event_type, occurred_at FROM events WHERE session_id = '{session}'",
    "one session, with its day": f"SELECT id, event_type, occurred_at FROM events WHERE session_id = '{session}' AND occurred_at >= '{day}' AND occurred_at < '{day}' + INTERVAL 2 DAY",
}


def partitions(sql):
    with c.cursor() as cur:
        cur.execute("EXPLAIN " + sql)
        used = cur.fetchone()[3]
    return len(used.split(",")) if used else 0


def delete_batch():
    """100,000 rows of the oldest month, then ROLLBACK: nothing is lost."""
    q(c, "START TRANSACTION")
    t = time.perf_counter()
    n = q(c, "DELETE FROM events ORDER BY id LIMIT 100000")
    took = time.perf_counter() - t
    q(c, "ROLLBACK")
    return n / took


before = {n: measure(c, sql) for n, sql in QUERIES.items()}
oldest = one(c, "SELECT COUNT(*) FROM events WHERE occurred_at < '2024-10-01'")
rate = delete_batch()
size = "SELECT ROUND((data_length + index_length) / 1048576) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'events'"
q(c, "SET SESSION information_schema_stats_expiry = 0")
size_before = one(c, size)

file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "sql", "t06_partition_events.sql")
t = time.perf_counter()
r = subprocess.run(["mysql", "-h", HOST, "-P", str(PORT), "-u", USER, DB], stdin=open(file), text=True,
                   capture_output=True, env=os.environ | {"MYSQL_PWD": PASSWORD})
if r.returncode:
    sys.exit(r.stderr)
out(f"\nsql/t06_partition_events.sql ran in {time.perf_counter() - t:.0f} s; events: {size_before:,.0f} -> {one(c, size):,.0f} MB")

out(f"\n{'query':<30}{'plain ms':>10}{'rows read':>13}{'partitioned ms':>16}{'rows read':>13}{'partitions':>12}")
total = one(c, "SELECT COUNT(*) FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name = 'events'")
for n, sql in QUERIES.items():
    b, bx = before[n]
    a, ax = measure(c, sql)
    out(f"{n:<30}{ms(b):>10}{bx or 0:>13,}{ms(a):>16}{ax or 0:>13,}{f'{partitions(sql)} of {total}':>12}")

out(f"\nRemoving the oldest month, 2024-09 ({oldest:,} rows)")
out(f"  DELETE, measured on 100,000 rows: {rate:,.0f} rows/s -> about {oldest / rate:,.0f} s for the month")
q(c, "DROP TABLE IF EXISTS events_2024_09")
q(c, "CREATE TABLE events_2024_09 LIKE events")
q(c, "ALTER TABLE events_2024_09 REMOVE PARTITIONING")
t = time.perf_counter()
q(c, "ALTER TABLE events EXCHANGE PARTITION p2024_09 WITH TABLE events_2024_09")
moved = time.perf_counter() - t
out(f"  EXCHANGE PARTITION, moves the month to its own table: {moved:.2f} s, {one(c, 'SELECT COUNT(*) FROM events_2024_09'):,} rows moved")
q(c, "ALTER TABLE events EXCHANGE PARTITION p2024_09 WITH TABLE events_2024_09")
q(c, "DROP TABLE events_2024_09")
if "--drop" in sys.argv:
    t = time.perf_counter()
    q(c, "ALTER TABLE events DROP PARTITION p2024_09")
    out(f"  DROP PARTITION: {time.perf_counter() - t:.2f} s")

out("\nThe next month")
last = "SELECT partition_name FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name = 'events' ORDER BY partition_ordinal_position DESC LIMIT 1, 1"
was = one(c, last)
t = time.perf_counter()
q(c, "CALL app_events_add_month()")
out(f"  CALL app_events_add_month(): {was} -> {one(c, last)} in {time.perf_counter() - t:.2f} s")
assert re.match(r"p\d{4}_\d\d$", one(c, last))
