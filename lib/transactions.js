import { Prisma } from "@prisma/client";

// Every write transaction goes through runTx: one isolation level, one retry rule.
//
// REPEATABLE READ is MySQL's default, written down here so a changed server default cannot
// change the app. It does not stop lost updates or write skew: the statements do that
// (conditional UPDATEs, UNIQUE keys). See docs/T04-transactions.md.
const ATTEMPTS = 5;

// Only temporary errors: deadlock (1213, the whole transaction was rolled back) and lock wait
// timeout (1205). Never a duplicate key or a failed check: those would fail again.
export const isTransient = (e) =>
  e?.code === "P2034" ||
  ["1213", "1205"].includes(String(e?.meta?.code)) ||
  /\b(1213|1205)\b.*(deadlock|lock wait timeout)/is.test(e?.message || "");

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export const runTx = async (db, label, fn) => {
  for (let attempt = 1; ; attempt++) {
    try {
      // fn runs again from its first SELECT: values read by a failed attempt are stale.
      // Prisma rolls back when fn throws, so a 1205 (which MySQL undoes only for the one
      // statement) never leaves a half-done transaction to be committed.
      return await db.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      });
    } catch (e) {
      if (!isTransient(e)) throw e;
      if (attempt >= ATTEMPTS)
        throw Object.assign(Error("The store is busy. Please try again."), {
          status: 503,
          cause: e,
        });
      // a random, growing pause, so the same transactions do not meet again
      let wait = Math.round(Math.random() * 20 * 2 ** attempt);
      console.warn(
        `Retry ${attempt}/${ATTEMPTS - 1} of ${label} in ${wait} ms (deadlock or lock timeout)`,
      );
      await sleep(wait);
    }
  }
};
