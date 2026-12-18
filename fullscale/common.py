"""Shared by the T01, T02, T03 and T06 measurements.

Connection: DB102_HOST, DB102_PORT (3316, the test server of ops/lab.sh), DB102_USER / DB102_PASSWORD
(db102 / db102). Database: DB102_DB (shopdb_full). Use the kit's virtual environment.
"""
import os
import statistics
import sys
import time

import pymysql

HOST = os.environ.get("DB102_HOST", "127.0.0.1")
PORT = int(os.environ.get("DB102_PORT", "3316"))
USER = os.environ.get("DB102_USER", "db102")
PASSWORD = os.environ.get("DB102_PASSWORD", "db102")
DB = os.environ.get("DB102_DB", "shopdb_full")
KIT = os.environ.get("KIT", os.path.expanduser("~/db102-capstone-kit"))
RESULTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "docs", "results")
NOW = "'2026-09-13'"  # the dataset's "today"


def connect():
    return pymysql.connect(host=HOST, port=PORT, user=USER, password=PASSWORD, database=DB, autocommit=True)


def q(c, sql, *args):
    with c.cursor() as cur:
        n = cur.execute(sql, args or None)
        return cur.fetchall() if cur.description else n


def one(c, sql, *args):
    return q(c, sql, *args)[0][0]


def measure(c, sql, runs=3):
    """(median ms, rows examined). A query slower than 10 s runs once; it is stopped after 120 s."""
    q(c, "SET SESSION max_execution_time = 120000")
    times = []
    for _ in range(runs):
        t = time.perf_counter()
        try:
            q(c, sql)
        except pymysql.err.OperationalError as e:
            if e.args[0] != 3024:
                raise
            return 120000.0, None
        times.append((time.perf_counter() - t) * 1000)
        if times[-1] > 10000:
            break
    examined = one(c, "SELECT rows_examined FROM performance_schema.events_statements_history"
                      " WHERE thread_id = PS_CURRENT_THREAD_ID() ORDER BY event_id DESC LIMIT 1")
    return statistics.median(times), examined


def plan(c, sql):
    return one(c, "EXPLAIN FORMAT=TREE " + sql)


def index_mb(c, table, index):
    return float(one(c, "SELECT COALESCE(SUM(stat_value), 0) * @@innodb_page_size / 1048576 FROM mysql.innodb_index_stats"
                        " WHERE database_name = DATABASE() AND stat_name = 'size' AND index_name = %s"
                        " AND (table_name = %s OR table_name LIKE CONCAT(%s, '#%%'))", index, table, table))


def ms(v):
    return f"{v:,.0f}" if v >= 100 else f"{v:.1f}" if v >= 1 else f"{v:.2f}"


class Report:
    """Prints and saves the same text."""

    def __init__(self, name):
        self.f = open(os.path.join(RESULTS, name), "w", encoding="utf8", newline="\n")

    def __call__(self, text=""):
        print(text, flush=True)
        self.f.write(text + "\n")
        self.f.flush()


def server_line(c):
    v, pool, flush, sync = q(c, "SELECT VERSION(), @@innodb_buffer_pool_size DIV 1048576,"
                                " @@innodb_flush_log_at_trx_commit, @@sync_binlog")[0]
    return f"MySQL {v}, {DB}, buffer pool {pool} MB, flush_log_at_trx_commit {flush}, sync_binlog {sync}"


def fail(text):
    sys.exit(text)
