import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
const db = new PrismaClient();
const arg = (key, fallback) =>
  Number(
    process.argv.find((a) => a.startsWith("--" + key + "="))?.split("=")[1] ??
      fallback,
  );
const storesCount = arg("stores", 200),
  ordersCount = arg("orders", 10000),
  eventsCount = arg("events", 90000),
  batch = arg("batch", 1000);
for (let [key, value] of Object.entries({
  storesCount,
  ordersCount,
  eventsCount,
  batch,
}))
  if (!Number.isSafeInteger(value) || value < 0) throw Error("Invalid " + key);
if (storesCount < 2 || batch < 1 || batch > 5000)
  throw Error("Use at least 2 stores and batch 1..5000");
const pick = (i) =>
  i % 10 < 8
    ? i % Math.max(1, Math.floor(storesCount * 0.1))
    : Math.floor(storesCount * 0.1) +
      (i % Math.max(1, storesCount - Math.floor(storesCount * 0.1)));
// 80% of rows go to the first 10% of merchants. Stable keys make reruns resumable.
try {
  const password = await bcrypt.hash("VendoraDemo2026!", 12);
  const customer = await db.user.upsert({
    where: { email: "benchmark-customer@vendora.test" },
    update: {},
    create: {
      email: "benchmark-customer@vendora.test",
      name: "Synthetic benchmark customer",
      password,
    },
  });
  const category = await db.category.upsert({
    where: { name: "Benchmark collection" },
    update: {},
    create: { name: "Benchmark collection" },
  });
  let stores = await db.store.findMany({
    orderBy: { id: "asc" },
    take: storesCount,
  });
  for (let i = stores.length; i < storesCount; i++) {
    let user = await db.user.upsert({
      where: { email: `benchmark-merchant-${i}@vendora.test` },
      update: {},
      create: {
        email: `benchmark-merchant-${i}@vendora.test`,
        name: `Demo merchant ${i}`,
        password,
        role: "MERCHANT",
      },
    });
    let store =
      (await db.store.findFirst({ where: { ownerId: user.id } })) ||
      (await db.store.create({
        data: {
          name: `Independent store ${String(i + 1).padStart(3, "0")}`,
          ownerId: user.id,
          status: "PENDING",
        },
      }));
    stores.push(store);
  }
  let products = [];
  for (let store of stores) {
    products.push(
      (await db.product.findFirst({ where: { storeId: store.id } })) ||
        (await db.product.create({
          data: {
            name: "Ceramic morning mug",
            description: "Synthetic product for database benchmarking.",
            price: "24.00",
            stock: 1000,
            storeId: store.id,
            categoryId: category.id,
          },
        })),
    );
  }
  // Stable keys and unique constraints allow an interrupted batch sequence to resume.
  for (let offset = 0; offset < ordersCount; offset += batch) {
    let n = Math.min(batch, ordersCount - offset);
    let rows = Array.from({ length: n }, (_, j) => ({
      customerId: customer.id,
      requestKey: `benchmark-v1-${offset + j}`,
      address: "Synthetic benchmark address",
      createdAt: new Date(
        Date.UTC(2025, 0, 1) + ((offset + j) % 525600) * 60000,
      ),
    }));
    await db.$transaction(
      async (tx) => {
        await tx.purchase.createMany({ data: rows, skipDuplicates: true });
        let purchases = await tx.purchase.findMany({
          where: { requestKey: { in: rows.map((r) => r.requestKey) } },
          select: { id: true, requestKey: true },
        });
        await tx.storeOrder.createMany({
          data: purchases.map((p) => ({
            purchaseId: p.id,
            storeId: stores[pick(Number(p.requestKey.split("-").at(-1)))].id,
            status: "DELIVERED",
          })),
          skipDuplicates: true,
        });
        let orders = await tx.storeOrder.findMany({
          where: { purchaseId: { in: purchases.map((p) => p.id) } },
          select: { id: true, storeId: true },
        });
        await tx.orderItem.createMany({
          data: orders.map((o) => {
            let p = products[stores.findIndex((s) => s.id === o.storeId)];
            return {
              orderId: o.id,
              productId: p.id,
              quantity: 1,
              price: p.price,
            };
          }),
          skipDuplicates: true,
        });
      },
      { timeout: 60000 },
    );
    console.log(
      `Orders ${Math.min(offset + batch, ordersCount)}/${ordersCount}`,
    );
  }
  for (let offset = 0; offset < eventsCount; offset += batch) {
    await db.activityEvent.createMany({
      data: Array.from(
        { length: Math.min(batch, eventsCount - offset) },
        (_, j) => ({
          eventKey: `benchmark-event-v1-${offset + j}`,
          storeId: stores[pick(offset + j)].id,
          eventType: ["PRODUCT_VIEW", "SEARCH", "ADD_TO_CART", "CHECKOUT"][
            (offset + j) % 4
          ],
          createdAt: new Date(
            Date.UTC(2025, 0, 1) + ((offset + j) % 31536000) * 1000,
          ),
        }),
      ),
      skipDuplicates: true,
    });
    if (offset % (batch * 10) === 0)
      console.log(
        `Events ${Math.min(offset + batch, eventsCount)}/${eventsCount}`,
      );
  }
  console.log(
    JSON.stringify(
      {
        stores: await db.store.count(),
        purchases: await db.purchase.count(),
        storeOrders: await db.storeOrder.count(),
        events: await db.activityEvent.count(),
      },
      null,
      2,
    ),
  );
} finally {
  await db.$disconnect();
}
