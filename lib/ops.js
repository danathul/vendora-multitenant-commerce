import { PrismaClient } from "@prisma/client";

// T09: the Operations page. Every 10 s one sample of the server's counters goes into memory (the
// last hour); the page reads those, so watching adds no load however often the page is open.
//
// MONITOR_DATABASE_URL: a login that may read performance_schema (sql/t09_monitoring.sql). Without
// it the app's own login is used, and what that login may not read is shown as unknown.
const EVERY = 10_000,
  KEEP = 360;
const samples = [];
let requests = [],
  errors = 0;

export const timeRequest = (req, res, next) => {
  let start = performance.now(),
    api = req.url.startsWith("/api");
  res.on("finish", () => {
    if (!api) return;
    requests.push(performance.now() - start);
    if (res.statusCode >= 500) errors++;
  });
  next();
};

// key, label, warning at, critical at, unit. docs/T09-operations.md: what to do for each one.
const CHECKS = [
  ["apiP95", "API answer time, p95", 300, 1000, "ms"],
  ["apiErrors", "API errors (5xx) per minute", 1, 5, ""],
  ["running", "Statements running at once", 16, 32, ""],
  ["connectionsPct", "Connections in use", 70, 90, "%"],
  ["diskReadPct", "Page requests that read the disk", 1, 5, "%"],
  ["lockWaits", "Row lock waits per second", 5, 50, ""],
  ["deadlocks", "Deadlocks per minute", 1, 10, ""],
  ["slow", "Slow queries per minute", 5, 30, ""],
  ["oldestTrx", "Oldest open transaction", 30, 120, "s"],
];
export const judge = (sample) =>
  CHECKS.map(([key, label, warn, bad, unit]) => {
    let value = sample?.[key] ?? null,
      state = "OK";
    if (value === null) state = "UNKNOWN";
    else if (value >= bad) state = "CRITICAL";
    else if (value >= warn) state = "WARNING";
    return { key, label, value, unit, warn, bad, state };
  });

// The counters only grow, so a rate is the difference between two readings.
export const toSample = (now, before, seconds, api) => {
  let rate = (name) =>
    Math.max(0, (now[name] ?? 0) - (before[name] ?? 0)) / seconds;
  let pages = rate("Innodb_buffer_pool_read_requests");
  return {
    qps: rate("Questions"),
    running: now.Threads_running,
    connectionsPct: (100 * now.Threads_connected) / now.max_connections,
    diskReadPct: pages ? (100 * rate("Innodb_buffer_pool_reads")) / pages : 0,
    lockWaits: rate("Innodb_row_lock_waits"),
    deadlocks: now.deadlocks === null ? null : rate("deadlocks") * 60,
    slow: rate("Slow_queries") * 60,
    oldestTrx: now.oldestTrx,
    apiRps: api.count / seconds,
    apiP95: api.p95,
    apiErrors: (api.errors * 60) / seconds,
  };
};

const p95 = (list) =>
  list.length
    ? [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) * 0.95)]
    : 0;
const n = (v) => (v === null || v === undefined ? null : Number(v));

export const opsRoutes = (app, { db, redis, elastic, route, auth }) => {
  let monitor = process.env.MONITOR_DATABASE_URL
    ? new PrismaClient({ datasourceUrl: process.env.MONITOR_DATABASE_URL })
    : db;
  // a part this login may not read becomes null instead of an error
  let optional = (promise) => promise.catch(() => null);

  let read = async () => {
    let [status, limits, deadlocks, trx] = await Promise.all([
      monitor.$queryRaw`SHOW GLOBAL STATUS WHERE Variable_name IN ('Questions', 'Threads_running',
        'Threads_connected', 'Innodb_buffer_pool_read_requests', 'Innodb_buffer_pool_reads',
        'Innodb_row_lock_waits', 'Slow_queries', 'Uptime')`,
      monitor.$queryRaw`SELECT @@max_connections AS n`,
      optional(
        monitor.$queryRaw`SELECT count AS n FROM information_schema.innodb_metrics WHERE name = 'lock_deadlocks'`,
      ),
      optional(
        monitor.$queryRaw`SELECT COALESCE(MAX(TIMESTAMPDIFF(SECOND, trx_started, NOW())), 0) AS n FROM information_schema.innodb_trx`,
      ),
    ]);
    return {
      ...Object.fromEntries(
        status.map((r) => [r.Variable_name, Number(r.Value)]),
      ),
      max_connections: Number(limits[0].n),
      deadlocks: n(deadlocks?.[0]?.n),
      oldestTrx: n(trx?.[0]?.n),
    };
  };

  let before = null,
    at = 0;
  const alerts = [];
  let lastChecks = [];
  let sample = async () => {
    let api = { count: requests.length, p95: p95(requests), errors };
    requests = [];
    errors = 0;
    try {
      let now = await read(),
        t = Date.now();
      // a restart sets the counters back to 0: wait for the next reading
      if (before && now.Uptime >= before.Uptime)
        samples.push({ at: t, ...toSample(now, before, (t - at) / 1000, api) });
      const current = judge(samples.at(-1));
      for (const check of current) {
        const prior = lastChecks.find(item => item.key === check.key);
        if (check.state === prior?.state || (!prior && ["OK","UNKNOWN"].includes(check.state))) continue;
        if (prior?.state === "UNKNOWN" && check.state === "OK") continue;
        alerts.unshift({ ...check, at: t, previous: prior?.state ?? "START" });
      }
      lastChecks = current;
      alerts.splice(50);
      if (samples.length > KEEP) samples.shift();
      before = now;
      at = t;
    } catch (e) {
      console.error("Monitor:", e.message);
      before = null;
    }
  };
  sample();
  setInterval(sample, EVERY).unref();

  app.get(
    "/api/health",
    route(async (req, res) => {
      let state = (p) =>
        p.then(
          () => "up",
          () => "down",
        );
      let [mysql, cache, search] = await Promise.all([
        state(db.$queryRaw`SELECT 1`),
        state(redis.ping()),
        state(elastic("_cluster/health")),
      ]);
      // without Elasticsearch the shop still works: search uses MySQL
      res
        .status(mysql === "up" && cache === "up" ? 200 : 503)
        .json({ mysql, redis: cache, elasticsearch: search });
    }),
  );

  app.get(
    "/api/admin/ops",
    route(async (req, res) => {
      auth(req, "ADMIN");
      let [[info], statements, tables] = await Promise.all([
        monitor.$queryRaw`SELECT VERSION() AS version, DATABASE() AS db, @@innodb_buffer_pool_size DIV 1048576 AS pool,
          @@innodb_flush_log_at_trx_commit AS flush_, @@sync_binlog AS sync_, @@log_bin AS binlog_`,
        optional(
          monitor.$queryRaw`SELECT LEFT(digest_text, 160) AS text_, count_star AS n, sum_timer_wait / 1e12 AS total_s,
              avg_timer_wait / 1e9 AS avg_ms, quantile_95 / 1e9 AS p95_ms, sum_rows_examined / count_star AS examined
            FROM performance_schema.events_statements_summary_by_digest
            WHERE schema_name = DATABASE() ORDER BY sum_timer_wait DESC LIMIT 8`,
        ),
        monitor.$queryRaw`SELECT table_name AS name_, table_rows AS n, data_length / 1048576 AS data_mb, index_length / 1048576 AS index_mb
          FROM information_schema.tables WHERE table_schema = DATABASE() ORDER BY data_length + index_length DESC LIMIT 8`,
      ]);
      res.json({
        server: {
          version: info.version,
          database: info.db,
          bufferPoolMb: n(info.pool),
          uptimeHours: before ? before.Uptime / 3600 : null,
          durable: [info.flush_, info.sync_, info.binlog_].every(
            (v) => Number(v) === 1,
          ),
        },
        checks: judge(samples.at(-1)),
        alerts,
        samples,
        statements: statements?.map((s) => ({
          text: s.text_.replaceAll("`", ""),
          count: n(s.n),
          totalS: n(s.total_s),
          avgMs: n(s.avg_ms),
          p95Ms: n(s.p95_ms),
          examined: n(s.examined),
        })),
        tables: tables.map((t) => ({
          name: t.name_,
          rows: n(t.n),
          dataMb: n(t.data_mb),
          indexMb: n(t.index_mb),
        })),
      });
    }),
  );
};
