import test from "node:test";
import assert from "node:assert/strict";
import { judge, toSample } from "./lib/ops.js";

const counters = {
  Questions: 1000,
  Threads_running: 2,
  Threads_connected: 30,
  max_connections: 300,
  Innodb_buffer_pool_read_requests: 5000,
  Innodb_buffer_pool_reads: 10,
  Innodb_row_lock_waits: 4,
  Slow_queries: 1,
  deadlocks: 3,
  oldestTrx: 0,
};

test("rates are the difference between two readings", () => {
  let now = {
    ...counters,
    Questions: 1500,
    Innodb_buffer_pool_read_requests: 6000,
    Innodb_buffer_pool_reads: 110,
    deadlocks: 5,
  };
  let s = toSample(now, counters, 10, { count: 40, p95: 12, errors: 1 });
  assert.equal(s.qps, 50);
  assert.equal(s.diskReadPct, 10);
  assert.equal(s.deadlocks, 12);
  assert.equal(s.connectionsPct, 10);
  assert.equal(s.apiRps, 4);
  assert.equal(s.apiErrors, 6);
});

test("checks: OK, warning, critical, and unknown when it cannot be read", () => {
  let state = (sample, key) => judge(sample).find((c) => c.key === key).state;
  assert.equal(state({ apiP95: 299 }, "apiP95"), "OK");
  assert.equal(state({ apiP95: 300 }, "apiP95"), "WARNING");
  assert.equal(state({ apiP95: 1000 }, "apiP95"), "CRITICAL");
  assert.equal(state({ deadlocks: null }, "deadlocks"), "UNKNOWN");
  assert.equal(state(undefined, "slow"), "UNKNOWN");
});
