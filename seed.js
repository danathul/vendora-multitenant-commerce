import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const db = new PrismaClient();
const password = await bcrypt.hash("VendoraDemo2026!", 12);

const tenantOf = async (storeId) =>
  (await db.store.findUnique({ where: { id: storeId } }))?.tenantId ??
  Promise.reject(Error(`Store ${storeId} not found: load the kit data first`));
for (const [email, name, role, tenantId] of [
  ["admin@vendora.test", "Platform Admin", "ADMIN", null],
  ["merchant@vendora.test", "Merchant A", "MERCHANT", await tenantOf(1)],
  ["merchant2@vendora.test", "Merchant B", "MERCHANT", await tenantOf(2)],
  ["customer@vendora.test", "Demo Customer", "CUSTOMER", null],
])
  await db.appUser.upsert({
    where: { email },
    update: { role, tenantId },
    create: { email, name, role, tenantId, passwordHash: password },
  });

const elastic = process.env.ELASTIC_URL || "http://localhost:9200";
let last = 0n,
  total = 0;
for (;;) {
  let batch = await db.product.findMany({
    where: { id: { gt: last } },
    orderBy: { id: "asc" },
    take: 1000,
    select: { id: true, title: true, category: true, sku: true, storeId: true },
  });
  if (!batch.length) break;
  let body =
    batch
      .flatMap((p) => [
        JSON.stringify({
          index: { _index: "vendora-products", _id: String(p.id) },
        }),
        JSON.stringify({
          name: p.title,
          category: p.category,
          sku: p.sku,
          storeId: p.storeId,
        }),
      ])
      .join("\n") + "\n";
  let r = await fetch(elastic + "/_bulk", {
    method: "POST",
    headers: { "Content-Type": "application/x-ndjson" },
    body,
  }).catch(() => null);
  if (!r?.ok || (await r.json()).errors) {
    console.warn(
      "Elasticsearch did not take the products: search will use MySQL's FULLTEXT index.",
    );
    break;
  }
  last = batch.at(-1).id;
  total += batch.length;
  process.stdout.write(`\rIndexed ${total} products`);
}
await fetch(elastic + "/vendora-products/_refresh", { method: "POST" }).catch(
  () => {},
);
await db.$disconnect();
console.log("\nSeed complete. Demo password: VendoraDemo2026!");
