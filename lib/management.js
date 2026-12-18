import { runTx } from "./transactions.js";

// UC numbers are those of the submitted proposal (Group3_Proposal.pdf).
// Profile and addresses (UC-06), store profile (UC-09), sales by period (UC-11),
// categories (UC-13) and user accounts (administrator).
const STATUSES =
  "pending paid fulfilled shipped delivered cancelled refunded".split(" ");
const DAY = 86400000;

export const managementRoutes = (app, tools) => {
  const { db, redis, route, auth, fail, id, page, owned, imageUrl } = tools,
    { orderInclude, orderDTO, indexProduct, COUNTRY } = tools;
  const text = (value) => String(value ?? "").trim();

  const profile = async (userId) => {
    let u = await db.appUser.findUnique({
      where: { id: BigInt(userId) },
      include: { addresses: { orderBy: { id: "asc" } } },
    });
    return {
      name: u.name,
      email: u.email,
      phone: u.phone || "",
      addresses: u.addresses.map((a) => ({
        id: a.id,
        address: a.address,
        city: a.city || "",
        country: a.countryCode,
      })),
    };
  };

  app.get(
    "/api/profile",
    route(async (req, res) => res.json(await profile(auth(req).id))),
  );

  app.put(
    "/api/profile",
    route(async (req, res) => {
      let user = auth(req),
        name = text(req.body.name),
        phone = text(req.body.phone);
      if (!name || name.length > 120)
        fail("Name required (120 characters max)");
      if (phone && !/^[+\d][\d\s-]{5,29}$/.test(phone))
        fail("Check the phone number");
      await db.appUser.update({
        where: { id: BigInt(user.id) },
        data: { name, phone: phone || null },
      });
      req.session.user.name = name;
      res.json(await profile(user.id));
    }),
  );

  app.post(
    "/api/profile/addresses",
    route(async (req, res) => {
      let user = auth(req),
        appUserId = BigInt(user.id),
        address = text(req.body.address),
        city = text(req.body.city),
        countryCode = text(req.body.country || COUNTRY).toUpperCase();
      if (
        address.length < 8 ||
        address.length > 300 ||
        city.length > 80 ||
        !/^[A-Z]{2}$/.test(countryCode)
      )
        fail("Check the address (8 to 300 characters), city and country");
      if ((await db.appUserAddress.count({ where: { appUserId } })) >= 10)
        fail("10 addresses at most");
      await db.appUserAddress.create({
        data: { appUserId, address, city: city || null, countryCode },
      });
      res.json(await profile(user.id));
    }),
  );

  app.delete(
    "/api/profile/addresses/:id",
    route(async (req, res) => {
      let user = auth(req);
      // the owner is in the WHERE: nobody can delete another user's address
      let gone = await db.appUserAddress.deleteMany({
        where: { id: id(req.params.id), appUserId: BigInt(user.id) },
      });
      if (!gone.count) fail("Address not found", 404);
      res.json(await profile(user.id));
    }),
  );

  app.put(
    "/api/merchant/store",
    route(async (req, res) => {
      let { store } = await owned(req),
        description = text(req.body.description);
      if (description.length > 500) fail("Description: 500 characters at most");
      let data = {
        description: description || null,
        logoUrl: imageUrl(req.body.logo),
      };
      await db.appStoreProfile.upsert({
        where: { storeId: store.id },
        update: data,
        create: { storeId: store.id, ...data },
      });
      res.json({ ok: true });
    }),
  );

  const day = (value, fallback) => {
    if (!value) return fallback;
    let d = new Date(value + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(+d))
      fail("Dates look like 2026-09-13");
    return d;
  };

  app.get(
    "/api/merchant/sales",
    route(async (req, res) => {
      let { store } = await owned(req),
        // without dates: the 30 days up to the store's newest order
        newest = await db.order.findFirst({
          where: { storeId: store.id },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { createdAt: true },
        }),
        last = (newest?.createdAt || new Date()).toISOString().slice(0, 10),
        to = day(req.query.to, new Date(last + "T00:00:00Z")),
        from = day(req.query.from, new Date(+to - 29 * DAY)),
        status = text(req.query.status).toLowerCase();
      if (from > to || to - from > 366 * DAY)
        fail("Choose a period of one year at most");
      if (status && !STATUSES.includes(status)) fail("Invalid status");
      let end = new Date(+to + DAY);
      // One snapshot, so the totals and the list belong together. The totals come from
      // idx_orders_store_created alone, without reading the orders.
      let [totals, orders] = await db.$transaction(
        [
          db.$queryRaw`SELECT status, COUNT(*) AS n, SUM(total) AS total FROM orders
            WHERE store_id = ${store.id} AND created_at >= ${from} AND created_at < ${end}
            GROUP BY status ORDER BY n DESC`,
          db.order.findMany({
            where: {
              storeId: store.id,
              tenantId: store.tenantId,
              createdAt: { gte: from, lt: end },
              ...(status && { status }),
            },
            include: orderInclude,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            ...page(req, 25),
          }),
        ],
        { isolationLevel: "RepeatableRead" },
      );
      let kept = totals.filter(
        (t) => !["cancelled", "refunded"].includes(t.status),
      );
      res.json({
        from: from.toISOString().slice(0, 10),
        to: to.toISOString().slice(0, 10),
        currency: store.currency,
        orderCount: kept.reduce((s, t) => s + Number(t.n), 0),
        revenue: kept.reduce((s, t) => s + Number(t.total), 0).toFixed(2),
        totals: totals.map((t) => ({
          status: t.status.toUpperCase(),
          orders: Number(t.n),
          total: Number(t.total).toFixed(2),
        })),
        orders: orders.map(orderDTO),
      });
    }),
  );

  const categoryName = (value) => {
    let name = text(value);
    if (!name || name.length > 60) fail("Name required (60 characters max)");
    return name;
  };

  app.post(
    "/api/admin/categories",
    route(async (req, res) => {
      auth(req, "ADMIN");
      let name = categoryName(req.body.name);
      await db.appCategory.upsert({
        where: { name },
        update: {},
        create: { name },
      });
      res.json({ id: name, name });
    }),
  );

  app.put(
    "/api/admin/categories/:name",
    route(async (req, res) => {
      auth(req, "ADMIN");
      let from = req.params.name,
        name = categoryName(req.body.name);
      let products = await runTx(db, "rename category", async (tx) => {
        let rows = await tx.product.findMany({
          where: { category: from },
          select: { id: true, title: true, sku: true, storeId: true },
        });
        await tx.appCategory.deleteMany({ where: { name: from } });
        await tx.appCategory.upsert({
          where: { name },
          update: {},
          create: { name },
        });
        // in id order: the lock order of checkout and cancel
        await tx.$executeRaw`UPDATE products SET category = ${name} WHERE category = ${from} ORDER BY id`;
        return rows;
      });
      await redis.del("categories");
      res.json({ id: name, name, products: products.length });
      for (let p of products) await indexProduct({ ...p, category: name });
    }),
  );

  app.delete(
    "/api/admin/categories/:name",
    route(async (req, res) => {
      auth(req, "ADMIN");
      let name = req.params.name;
      if (await db.product.findFirst({ where: { category: name } }))
        fail("Products still use this category. Rename it instead", 409);
      await db.appCategory.deleteMany({ where: { name } });
      await redis.del("categories");
      res.json({ ok: true });
    }),
  );

  app.get(
    "/api/admin/users",
    route(async (req, res) => {
      auth(req, "ADMIN");
      let q = text(req.query.q).slice(0, 100);
      res.json(
        await db.appUser.findMany({
          where: q
            ? { OR: [{ email: { contains: q } }, { name: { contains: q } }] }
            : {},
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            status: true,
            createdAt: true,
          },
          orderBy: { id: "desc" },
          ...page(req, 50),
        }),
      );
    }),
  );

  app.post(
    "/api/admin/users/:id",
    route(async (req, res) => {
      let admin = auth(req, "ADMIN"),
        status = req.body.status,
        userId = id(req.params.id);
      if (!["ACTIVE", "BLOCKED"].includes(status)) fail("Invalid status");
      if (userId === BigInt(admin.id)) fail("You cannot block yourself");
      let changed = await db.appUser.updateMany({
        where: { id: userId },
        data: { status },
      });
      if (!changed.count) fail("User not found", 404);
      res.json({ ok: true });
    }),
  );
};
