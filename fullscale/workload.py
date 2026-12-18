"""T01: run the kit's workload and rank its queries from the server's own counters.

    python fullscale/workload.py before          # -> docs/results/T01-workload-before.txt
    python fullscale/workload.py after [seconds]  # default 120 s, 8 threads
"""
import subprocess
import sys

from common import DB, HOST, KIT, PORT, Report, connect, q, server_line

label = sys.argv[1]
seconds = sys.argv[2] if len(sys.argv) > 2 else "120"
c = connect()
out = Report(f"T01-workload-{label}.txt")
out(server_line(c))
q(c, "TRUNCATE TABLE performance_schema.events_statements_summary_by_digest")
r = subprocess.run([sys.executable, f"{KIT}/workload/run_workload.py", "--host", HOST, "--port", str(PORT),
                    "--db", DB, "--threads", "8", "--duration", seconds], text=True, capture_output=True)
if r.returncode:
    sys.exit(r.stderr)
out("\n".join(line for line in r.stdout.splitlines() if not line.strip().endswith(" statements")))

out("\nTen worst statements by total time (performance_schema digests)")
out(f"{'#':>2} {'execs':>7} {'total s':>8} {'% time':>7} {'avg ms':>9} {'p95 ms':>9} {'examined':>12} {'sent':>7} {'no index':>8}  statement")
rows = q(c, """
  SELECT COUNT_STAR, SUM_TIMER_WAIT / 1e12, 100 * SUM_TIMER_WAIT / SUM(SUM_TIMER_WAIT) OVER (), AVG_TIMER_WAIT / 1e9,
         QUANTILE_95 / 1e9, SUM_ROWS_EXAMINED / COUNT_STAR, SUM_ROWS_SENT / COUNT_STAR, SUM_NO_INDEX_USED, DIGEST_TEXT
  FROM performance_schema.events_statements_summary_by_digest
  WHERE SCHEMA_NAME = %s AND (DIGEST_TEXT LIKE 'SELECT /*+%%' OR DIGEST_TEXT LIKE 'SELECT%%FROM%%' OR DIGEST_TEXT LIKE 'INSERT%%' OR DIGEST_TEXT LIKE 'UPDATE%%')
  ORDER BY SUM_TIMER_WAIT DESC LIMIT 10""", DB)
for i, (n, total, pct, avg, p95, ex, sent, noidx, text) in enumerate(rows, 1):
    text = text.replace("`", "").split("*/ ")[-1]
    out(f"{i:>2} {n:>7} {total:>8.1f} {pct:>7.1f} {avg:>9.1f} {p95:>9.1f} {ex:>12,.0f} {sent:>7.0f} {noidx:>8}  {text[:110]}")
