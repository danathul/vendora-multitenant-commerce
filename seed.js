import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
const db = new PrismaClient();
// Development-only accounts: do not reuse these credentials outside local demos.
const password = await bcrypt.hash("VendoraDemo2026!", 12);
for (const [email, name, role] of [
  ["admin@vendora.test", "Platform Admin", "ADMIN"],
  ["merchant@vendora.test", "Luna Studio", "MERCHANT"],
  ["merchant2@vendora.test", "North Goods", "MERCHANT"],
  ["customer@vendora.test", "Demo Customer", "CUSTOMER"],
])
  await db.user.upsert({
    where: { email },
    update: {},
    create: { email, name, role, password },
  });
for (let name of ["Home & Living", "Accessories", "Essentials"])
  await db.category.upsert({ where: { name }, update: {}, create: { name } });
if (!(await db.store.count())) {
  for (let [email, name] of [
    ["merchant@vendora.test", "Luna Studio"],
    ["merchant2@vendora.test", "North Goods"],
  ]) {
    let owner = await db.user.findUnique({ where: { email } });
    await db.store.create({
      data: { name, status: "APPROVED", ownerId: owner.id },
    });
  }
  let stores = await db.store.findMany(),
    categories = await db.category.findMany();
  for (let [i, name] of [
    "Ceramic morning mug",
    "Everyday canvas tote",
    "Sculptural table lamp",
    "Linen cushion",
    "Classic desk notebook",
    "Minimal wall clock",
  ].entries())
    await db.product.create({
      data: {
        name,
        description: "Thoughtfully selected for everyday living.",
        price: 18 + i * 13,
        stock: 30,
        storeId: stores[i % 2].id,
        categoryId: categories[i % 3].id,
      },
    });
}
for (let p of await db.product.findMany()) {
  let r = await fetch(
    process.env.ELASTIC_URL +
      "/vendora-products/_doc/" +
      p.id +
      "?refresh=true",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: p.name,
        description: p.description,
        storeId: p.storeId,
      }),
    },
  );
  if (!r.ok) throw Error("Search indexing failed");
}
await db.$disconnect();
console.log("Seed complete. Demo password: VendoraDemo2026!");
