"""T02: what our indexes cost on INSERT. Copies of orders and events, with and without the indexes.

    python fullscale/write_tax.py      # needs sql/t02_indexes.sql applied; -> T02-write-tax.txt
"""
import time

from common import Report, connect, one, q, server_line

ROWS, BATCH = 200_000, 1000
c = connect()
out = Report("T02-write-tax.txt")
out(server_line(c))
out(f"{ROWS:,} rows in batches of {BATCH}, one COMMIT per batch\n")
out(f"{'table':<8}{'secondary indexes':>19}{'rows/s':>10}{'redo MB':>9}")
status = lambda n: int(one(c, f"SELECT variable_value FROM performance_schema.global_status WHERE variable_name = '{n}'"))  # noqa: E731
for table in ("orders", "events"):
    keys = [r[0] for r in q(c, "SELECT DISTINCT index_name FROM information_schema.statistics WHERE table_schema = DATABASE()"
                               " AND table_name = %s AND index_name <> 'PRIMARY'", table)]
    top = one(c, f"SELECT MAX(id) FROM {table}")
    for indexed in (False, True):
        q(c, "DROP TABLE IF EXISTS tax_test")
        q(c, f"CREATE TABLE tax_test LIKE {table}")  # LIKE copies indexes, not foreign keys
        if not indexed:
            q(c, "ALTER TABLE tax_test " + ", ".join(f"DROP INDEX {k}" for k in keys))
        # the rows are in memory first, so only the write is measured
        q(c, f"SELECT COUNT(*) FROM {table} WHERE id > {top - ROWS * 2} AND tenant_id > 0")
        redo, t = status("Innodb_os_log_written"), time.perf_counter()
        for first in range(top - ROWS, top, BATCH):
            q(c, f"INSERT INTO tax_test SELECT * FROM {table} WHERE id > {first} AND id <= {first + BATCH}")
        took = time.perf_counter() - t
        n = one(c, "SELECT COUNT(*) FROM tax_test")
        out(f"{table:<8}{len(keys) if indexed else 0:>19}{n / took:>10,.0f}{(status('Innodb_os_log_written') - redo) / 1048576:>9,.0f}")
    q(c, "DROP TABLE tax_test")
