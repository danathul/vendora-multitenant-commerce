import "dotenv/config";
import express from "express";
import session from "express-session";
import { RedisStore } from "connect-redis";
import { createClient } from "redis";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
const db = new PrismaClient(),
  redis = createClient({ url: process.env.REDIS_URL });
redis.on("error", (e) => console.error("Redis:", e.message));
await redis.connect();
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)
  throw Error("Set SESSION_SECRET (32+ characters)");
const app = express();
app.use(express.json({ limit: "50kb" }));
app.use((req, res, next) => {
  if (
    !["GET", "HEAD"].includes(req.method) &&
    req.get("origin") &&
    new URL(req.get("origin")).host !== req.get("host")
  )
    return res.status(403).json({ error: "Origin rejected" });
  next();
});
app.use(
  session({
    store: new RedisStore({ client: redis, prefix: "session:" }),
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 86400000,
    },
  }),
);
const route = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res)).catch(next);
const fail = (text, status = 400) => {
  throw Object.assign(Error(text), { status });
};
const auth = (req, role) => {
  if (!req.session.user) fail("Please sign in", 401);
  if (role && req.session.user.role !== role) fail("Access denied", 403);
  return req.session.user;
};
// Resolve store ownership from the authenticated session, never from client input.
const owned = async (req) => {
  let user = auth(req, "MERCHANT");
  let store = await db.store.findFirst({
    where: { ownerId: user.id, status: "APPROVED" },
  });
  if (!store) fail("Store awaiting approval", 403);
  return store;
};
const cartKey = (req) => "cart:" + req.sessionID;
const cart = async (req) => JSON.parse((await redis.get(cartKey(req))) || "[]");
const elastic = async (path, method = "GET", body) => {
  let r = await fetch(
    (process.env.ELASTIC_URL || "http://localhost:9200") + "/" + path,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    },
  );
  if (!r.ok) throw Error("Search service unavailable");
  return r.json();
};
app.use((req, res, next) => {
  res.on("finish", () => {
    elastic("vendora-events/_doc", "POST", {
      "@timestamp": new Date().toISOString(),
      method: req.method,
      path: req.path,
      status: res.statusCode,
      userId: req.session?.user?.id,
    }).catch(() => {});
  });
  next();
});
app.get("/api/me", (req, res) => res.json(req.session.user || null));
app.post(
  "/api/register",
  route(async (req, res) => {
    let { name, email, password, storeName } = req.body;
    if (
      !name ||
      !/^\S+@\S+\.\S+$/.test(email) ||
      typeof password !== "string" ||
      password.length < 10
    )
      fail("Name, valid email and password of 10+ characters required");
    let user = await db.user.create({
      data: {
        name,
        email: email.toLowerCase(),
        password: await bcrypt.hash(password, 12),
        role: storeName ? "MERCHANT" : "CUSTOMER",
        ...(storeName ? { stores: { create: { name: storeName } } } : {}),
      },
      select: { id: true, name: true, role: true },
    });
    res.json(user);
  }),
);
app.post(
  "/api/login",
  route(async (req, res) => {
    const email = String(req.body.email || "").toLowerCase(),
      key = "attempt:" + req.ip + ":" + email;
    let attempts = await redis.incr(key);
    if (attempts === 1) await redis.expire(key, 300);
    if (attempts > 20) fail("Try again in five minutes", 429);
    let u = await db.user.findUnique({ where: { email } });
    if (
      !u ||
      !(await bcrypt.compare(String(req.body.password || ""), u.password))
    )
      fail("Invalid email or password", 401);
    let oldCart = await cart(req);
    await new Promise((ok, no) =>
      req.session.regenerate((e) => (e ? no(e) : ok())),
    );
    req.session.user = { id: u.id, name: u.name, role: u.role };
    await redis.set(cartKey(req), JSON.stringify(oldCart), { EX: 86400 });
    res.json(req.session.user);
  }),
);
app.post(
  "/api/logout",
  route(async (req, res) => {
    await new Promise((ok, no) =>
      req.session.destroy((e) => (e ? no(e) : ok())),
    );
    res.json({ ok: true });
  }),
);
app.get(
  "/api/categories",
  route(async (req, res) => res.json(await db.category.findMany())),
);
// Re-check visibility in MySQL even when search results come from Elasticsearch.
app.get(
  "/api/products",
  route(async (req, res) => {
    let where = { active: true, store: { status: "APPROVED" } };
    if (req.query.q) {
      let result = await elastic("vendora-products/_search", "POST", {
        size: 100,
        query: {
          multi_match: {
            query: String(req.query.q),
            fields: ["name", "description"],
          },
        },
      });
      where.id = { in: result.hits.hits.map((h) => Number(h._id)) };
    }
    if (req.query.category) where.categoryId = Number(req.query.category);
    res.json(
      await db.product.findMany({
        where,
        include: { store: true, category: true },
        take: 100,
        orderBy: { id: "desc" },
      }),
    );
  }),
);
app.get(
  "/api/cart",
  route(async (req, res) => {
    req.session.visited = true;
    res.json(await cart(req));
  }),
);
app.put(
  "/api/cart",
  route(async (req, res) => {
    req.session.visited = true;
    let { productId, quantity } = req.body;
    if (
      !Number.isInteger(productId) ||
      !Number.isInteger(quantity) ||
      quantity < 0 ||
      quantity > 1000
    )
      fail("Invalid quantity");
    let p = await db.product.findFirst({
      where: { id: productId, active: true, store: { status: "APPROVED" } },
    });
    if (!p || p.stock < quantity)
      fail("Product unavailable or insufficient stock");
    let items = (await cart(req)).filter((i) => i.productId !== productId);
    if (quantity)
      items.push({ productId, quantity, name: p.name, price: p.price });
    await redis.set(cartKey(req), JSON.stringify(items), { EX: 86400 });
    res.json(items);
  }),
);
// Commit purchase records and conditional stock decrements as a single transaction.
// A customer-scoped request key prevents successful retries from creating another purchase.
app.post(
  "/api/checkout",
  route(async (req, res) => {
    let user = auth(req),
      { address, requestKey } = req.body;
    if (
      typeof address !== "string" ||
      address.trim().length < 8 ||
      typeof requestKey !== "string" ||
      requestKey.length > 100 ||
      requestKey.length < 16
    )
      fail("Address and checkout key required");
    let key = user.id + ":" + requestKey;
    let existing = await db.purchase.findUnique({ where: { requestKey: key } });
    if (existing) return res.json(existing);
    let items = await cart(req);
    if (!items.length) fail("Your cart is empty");
    let result = await db.$transaction(async (tx) => {
      let purchase = await tx.purchase.create({
          data: { customerId: user.id, requestKey: key, address },
        }),
        groups = new Map();
      for (let item of [...items].sort((a, b) => a.productId - b.productId)) {
        let p = await tx.product.findFirst({
          where: {
            id: item.productId,
            active: true,
            store: { status: "APPROVED" },
          },
        });
        if (!p) fail("Product unavailable");
        let changed = await tx.product.updateMany({
          where: { id: p.id, stock: { gte: item.quantity } },
          data: { stock: { decrement: item.quantity } },
        });
        if (!changed.count) fail("Insufficient stock for " + p.name);
        if (!groups.has(p.storeId)) groups.set(p.storeId, []);
        groups
          .get(p.storeId)
          .push({ productId: p.id, quantity: item.quantity, price: p.price });
      }
      for (let [storeId, rows] of groups)
        await tx.storeOrder.create({
          data: { purchaseId: purchase.id, storeId, items: { create: rows } },
        });
      return purchase;
    });
    await redis.del(cartKey(req));
    res.json(result);
  }),
);
app.get(
  "/api/orders",
  route(async (req, res) => {
    let u = auth(req);
    res.json(
      await db.storeOrder.findMany({
        where: { purchase: { customerId: u.id } },
        include: {
          store: true,
          items: { include: { product: true } },
          purchase: true,
        },
        orderBy: { id: "desc" },
        take: 100,
      }),
    );
  }),
);
// Claim only a pending order before restoring stock, so cancellation cannot restore it twice.
app.post(
  "/api/orders/:id/cancel",
  route(async (req, res) => {
    let u = auth(req);
    await db.$transaction(async (tx) => {
      let changed = await tx.storeOrder.updateMany({
        where: {
          id: Number(req.params.id),
          status: "PENDING",
          purchase: { customerId: u.id },
        },
        data: { status: "CANCELLED" },
      });
      if (!changed.count) fail("Only your pending order can be cancelled");
      let items = await tx.orderItem.findMany({
        where: { orderId: Number(req.params.id) },
      });
      for (let i of items)
        await tx.product.update({
          where: { id: i.productId },
          data: { stock: { increment: i.quantity } },
        });
    });
    res.json({ ok: true });
  }),
);
app.get(
  "/api/merchant",
  route(async (req, res) => {
    let s = await owned(req);
    res.json({
      store: s,
      products: await db.product.findMany({ where: { storeId: s.id } }),
      orders: await db.storeOrder.findMany({
        where: { storeId: s.id },
        include: { items: { include: { product: true } } },
        take: 100,
        orderBy: { id: "desc" },
      }),
    });
  }),
);
app.post(
  "/api/merchant/products",
  route(async (req, res) => {
    let s = await owned(req),
      {
        name,
        description = "",
        price,
        stock,
        categoryId,
        id,
        active = true,
      } = req.body;
    if (
      typeof name !== "string" ||
      !name.trim() ||
      !Number.isFinite(Number(price)) ||
      Number(price) <= 0 ||
      !Number.isInteger(stock) ||
      stock < 0 ||
      !Number.isInteger(categoryId)
    )
      fail("Check product fields");
    let data = {
      name,
      description,
      price: String(price),
      stock,
      categoryId,
      active: Boolean(active),
    };
    let p;
    if (id) {
      let count = await db.product.updateMany({
        where: { id, storeId: s.id },
        data,
      });
      if (!count.count) fail("Product not found", 404);
      p = await db.product.findUnique({ where: { id } });
    } else p = await db.product.create({ data: { ...data, storeId: s.id } });
    await elastic("vendora-products/_doc/" + p.id + "?refresh=true", "PUT", {
      name: p.name,
      description: p.description,
      storeId: s.id,
    }).catch(() => {});
    res.json(p);
  }),
);
app.post(
  "/api/merchant/orders/:id",
  route(async (req, res) => {
    let s = await owned(req),
      status = req.body.status,
      previous = { SHIPPED: "PENDING", DELIVERED: "SHIPPED" }[status];
    if (!previous) fail("Invalid status");
    let result = await db.storeOrder.updateMany({
      where: { id: Number(req.params.id), storeId: s.id, status: previous },
      data: { status },
    });
    if (!result.count) fail("Order not found or invalid transition");
    res.json({ ok: true });
  }),
);
app.get(
  "/api/admin/stores",
  route(async (req, res) => {
    auth(req, "ADMIN");
    res.json(
      await db.store.findMany({
        include: { owner: { select: { name: true, email: true } } },
      }),
    );
  }),
);
app.post(
  "/api/admin/stores/:id",
  route(async (req, res) => {
    auth(req, "ADMIN");
    if (!["APPROVED", "SUSPENDED", "REJECTED"].includes(req.body.status))
      fail("Invalid status");
    res.json(
      await db.store.update({
        where: { id: Number(req.params.id) },
        data: { status: req.body.status },
      }),
    );
  }),
);
app.post(
  "/api/admin/categories",
  route(async (req, res) => {
    auth(req, "ADMIN");
    if (!req.body.name?.trim()) fail("Name required");
    res.json(
      await db.category.create({ data: { name: req.body.name.trim() } }),
    );
  }),
);
app.use(express.static("dist"));
app.use((e, req, res, next) => {
  console.error(e.message);
  res
    .status(e.status || (e.code === "P2002" ? 409 : 500))
    .json({
      error: e.status
        ? e.message
        : e.code === "P2002"
          ? "Already exists or duplicate request"
          : "Service error. Check server logs.",
    });
});
app.listen(process.env.PORT || 3001, "127.0.0.1", () =>
  console.log("Vendora API ready on http://localhost:3001"),
);
