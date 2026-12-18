import test from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { isTransient, runTx } from "./lib/transactions.js";

const deadlock = () => Object.assign(Error("deadlock"), { code: "P2034" });
const fakeDb = (failures, error) => {
  let db = {
    calls: 0,
    $transaction: async (fn) => {
      if (++db.calls <= failures) throw error();
      return fn({});
    },
  };
  return db;
};

test("a deadlock is retried from the start, then succeeds", async () => {
  let db = fakeDb(2, deadlock);
  assert.equal(await runTx(db, "test", async () => "done"), "done");
  assert.equal(db.calls, 3);
});

test("gives up after 5 attempts with 503", async () => {
  let db = fakeDb(99, deadlock);
  await assert.rejects(
    runTx(db, "test", async () => {}),
    { status: 503 },
  );
  assert.equal(db.calls, 5);
});

test("a duplicate key or a business error is never retried", async () => {
  for (let error of [
    () => Object.assign(Error("duplicate"), { code: "P2002" }),
    () => Object.assign(Error("Insufficient stock"), { status: 400 }),
  ]) {
    let db = fakeDb(99, error);
    await assert.rejects(runTx(db, "test", async () => {}));
    assert.equal(db.calls, 1);
  }
});

// Real MySQL errors through Prisma. Uses two hidden products it creates and deletes.
test(
  "real 1213 and 1205 errors are recognised and recovered",
  { skip: !process.env.INTEGRATION },
  async () => {
    let db = new PrismaClient(),
      store = await db.store.findFirst(),
      [a, b] = await Promise.all(
        ["a", "b"].map((s) =>
          db.product.create({
            data: {
              tenantId: store.tenantId,
              storeId: store.id,
              sku: `TX-${Date.now().toString(36)}-${s}`,
              title: "Transaction test",
              category: "Test",
              price: "1.00",
              stockQty: 100,
              isActive: false,
              createdAt: new Date(),
            },
          }),
        ),
      );
    const take = (tx, p) =>
      tx.product.updateMany({
        where: { id: p.id, stockQty: { gte: 1 } },
        data: { stockQty: { decrement: 1 } },
      });
    const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
    try {
      let runs = 0;
      const both = (first, second) =>
        runTx(db, "deadlock test", async (tx) => {
          runs++;
          await take(tx, first);
          await pause(200);
          await take(tx, second);
        });
      await Promise.all([both(a, b), both(b, a)]);
      assert.ok(runs >= 3, "one of the two was rolled back and ran again");
      for (let p of [a, b])
        assert.equal(
          (await db.product.findUnique({ where: { id: p.id } })).stockQty,
          98,
        );

      let error,
        holder = db.$transaction(async (tx) => {
          await take(tx, a);
          await pause(2500);
        });
      await pause(200);
      await db
        .$transaction(async (tx) => {
          await tx.$executeRaw`SET SESSION innodb_lock_wait_timeout = 1`;
          await take(tx, a);
        })
        .catch((e) => (error = e));
      await holder;
      assert.ok(error && isTransient(error), `1205 recognised: ${error}`);
    } finally {
      await db.product.deleteMany({ where: { id: { in: [a.id, b.id] } } });
      await db.$disconnect();
    }
  },
);
