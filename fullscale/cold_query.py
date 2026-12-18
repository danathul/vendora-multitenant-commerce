"""T03: the same query for a small and for the biggest store, with an empty and with a warm cache.

    python fullscale/cold_query.py [store ...]     # default 150 and 1; -> docs/results/T03-cold-<db>-<label>.txt
    LABEL=indexed python fullscale/cold_query.py   # name of the result file, default "kit"

Restarts the test server (ops/lab.sh) before every cold run: never point it at a real server.
"""
import os
import statistics
import subprocess
import sys

from common import DB, PORT, Report, connect, one, plan, q, server_line
import time

if PORT != 3316:
    sys.exit("this test restarts the server: only for the test server on port 3316")
lab = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "ops", "lab.sh")
stores = [int(s) for s in sys.argv[1:]] or [150, 1]
READS = "SELECT variable_value FROM performance_schema.global_status WHERE variable_name = 'Innodb_pages_read'"  # read-ahead included
sql = "SELECT id, order_number, status, total, created_at FROM orders WHERE store_id = {} ORDER BY created_at DESC LIMIT 20"


def run(c, store):
    before, t = int(one(c, READS)), time.perf_counter()
    q(c, sql.format(store))
    return (time.perf_counter() - t) * 1000, int(one(c, READS)) - before


c = connect()
out = Report(f"T03-cold-{DB}-{os.environ.get('LABEL', 'kit')}.txt")
out(server_line(c))
out(f"{sql.format('?')}\n\n{'store':>6}{'orders':>10}{'cold ms':>10}{'pages read':>12}{'warm ms':>10}   (medians of 3)")
for store in stores:
    cold, pages, warm = [], [], []
    for _ in range(3):
        c = connect()
        # do not save the list of cached pages, or the restart would warm the cache again
        q(c, "SET GLOBAL innodb_buffer_pool_dump_at_shutdown = OFF")
        q(c, "SET GLOBAL innodb_buffer_pool_dump_pct = 1")
        c.close()
        subprocess.run(["bash", lab, "stop"], check=True, stdout=subprocess.DEVNULL)
        dump = os.path.expanduser(os.environ.get("LAB_HOME", "~/vendora-lab") + "/main/data/ib_buffer_pool")
        if os.path.exists(dump):
            os.remove(dump)
        # the operating system's cache too, as far as a normal user can: ask it to drop these files
        for root, _, files in os.walk(os.path.dirname(dump) + "/" + DB):
            for f in files:
                with open(os.path.join(root, f), "rb") as h:
                    os.posix_fadvise(h.fileno(), 0, 0, os.POSIX_FADV_DONTNEED)
        subprocess.run(["bash", lab, "start"], check=True, stdout=subprocess.DEVNULL)
        c = connect()
        q(c, "SELECT 1 FROM orders LIMIT 1")  # opens the table, so that is not measured
        m, p = run(c, store)
        cold.append(m)
        pages.append(p)
        warm.append(statistics.median(run(c, store)[0] for _ in range(3)))
    n = one(c, "SELECT COUNT(*) FROM orders WHERE store_id = %s", store)
    out(f"{store:>6}{n:>10,}{statistics.median(cold):>10,.1f}{statistics.median(pages):>12,.0f}{statistics.median(warm):>10,.1f}")
out("\n" + plan(c, sql.format(stores[-1])))
