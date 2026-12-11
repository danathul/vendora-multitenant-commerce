import "dotenv/config";
import crypto from "node:crypto";
import express from "express";
import session from "express-session";
import { RedisStore } from "connect-redis";
import { createClient } from "redis";
import { Prisma, PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const db = new PrismaClient({
    transactionOptions: { timeout: 30000, maxWait: 10000 },
  }),
  redis = createClient({ url: process.env.REDIS_URL });
redis.on("error", (e) => console.error("Redis:", e.message));
await redis.connect();
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)
  throw Error("Set SESSION_SECRET (32+ characters)");
const COUNTRY = (process.env.DEFAULT_COUNTRY || "PS").toUpperCase(),
  CURRENCY = (process.env.DEFAULT_CURRENCY || "ILS").toUpperCase(),
  PAGE_MAX = 100;

const app = express();

app.set("json replacer", (k, v) => (typeof v === "bigint" ? Number(v) : v));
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
const id = (value) => {
  let n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) fail("Invalid id", 404);
  return BigInt(n);
};
const page = (req, size = PAGE_MAX) => {
  let p = Math.max(1, Number.parseInt(req.query.page) || 1),
    limit = Math.min(
      PAGE_MAX,
      Math.max(1, Number.parseInt(req.query.limit) || size),
    );
  return { skip: (p - 1) * limit, take: limit };
};
const cents = (decimal) => Math.round(Number(decimal) * 100);
const money = (c) => (c / 100).toFixed(2);

const visibleStore = {
  OR: [
    { approval: { is: null } },
    { approval: { is: { status: "APPROVED" } } },
  ],
};
const storeStatus = (s) => s.approval?.status || "APPROVED";

const owned = async (req) => {
  let user = auth(req, "MERCHANT");
  if (!user.tenantId) fail("No merchant account linked", 403);
  let stores = await db.store.findMany({
    where: { tenantId: user.tenantId, ...visibleStore },
    orderBy: { id: "asc" },
  });
  if (!stores.length) fail("Store awaiting approval", 403);
  let wanted = Number(req.query.store || req.body?.store || stores[0].id);
  let store = stores.find((s) => s.id === wanted);
  if (!store) fail("Store not found", 404);
  return { store, stores };
};

const productDTO = (p) => ({
  id: p.id,
  name: p.title,
  sku: p.sku,
  description: p.category + " · " + p.sku,
  price: p.price,
  stock: p.stockQty,
  active: p.isActive,
  storeId: p.storeId,
  category: { id: p.category, name: p.category },
  currency: p.store?.currency,
  store: p.store ? { id: p.store.id, name: p.store.name } : undefined,
});
const orderDTO = (o) => ({
  id: o.id,
  purchaseId: o.checkout?.checkoutId,
  orderNumber: o.orderNumber,
  storeId: o.storeId,
  store: o.store ? { id: o.store.id, name: o.store.name } : undefined,
  status: o.status.toUpperCase(),
  currency: o.currency,
  total: o.total,
  createdAt: o.createdAt,
  items: (o.items || []).map((i) => ({
    id: i.id,
    quantity: i.quantity,
    price: i.unitPrice,
    product: { id: i.productId, name: i.product?.title },
  })),
});
const orderInclude = {
  store: true,
  checkout: true,
  items: { include: { product: true }, orderBy: { id: "asc" } },
};

const sessionKey = (req) =>
  crypto.createHash("md5").update(req.sessionID).digest("hex");
const device = (req) =>
  /mobile|android|iphone/i.test(req.get("user-agent") || "")
    ? "mobile"
    : "desktop";
const logEvent = (req, row) => {
  req.session.visited = true;
  db.event
    .create({
      data: {
        sessionId: sessionKey(req),
        device: device(req),
        countryCode: COUNTRY,
        occurredAt: new Date(),
        ...row,
      },
    })
    .catch((e) => console.error("Event:", e.message));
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
const indexProduct = (p) =>
  elastic("vendora-products/_doc/" + p.id + "?refresh=true", "PUT", {
    name: p.title,
    category: p.category,
    sku: p.sku,
    storeId: p.storeId,
  }).catch(() => {});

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
const slugify = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 100) || "store";

app.post(
  "/api/register",
  route(async (req, res) => {
    let { name, email, password, storeName } = req.body;
    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof email !== "string" ||
      !/^\S+@\S+\.\S+$/.test(email) ||
      typeof password !== "string" ||
      password.length < 10 ||
      (storeName !== undefined &&
        storeName !== "" &&
        typeof storeName !== "string")
    )
      fail("Name, valid email and password of 10+ characters required");
    let passwordHash = await bcrypt.hash(password, 12);
    let user = await db.$transaction(async (tx) => {
      let tenantId = null;
      if (storeName?.trim()) {
        let now = new Date();
        let tenant = await tx.tenant.create({
          data: {
            name: storeName.trim(),
            countryCode: COUNTRY,
            createdAt: now,
          },
        });
        let store = await tx.store.create({
          data: {
            tenantId: tenant.id,
            name: storeName.trim(),
            slug:
              slugify(storeName) + "-" + crypto.randomBytes(3).toString("hex"),
            currency: CURRENCY,
            createdAt: now,
          },
        });
        await tx.appStoreApproval.create({
          data: { storeId: store.id, status: "PENDING" },
        });
        tenantId = tenant.id;
      }
      return tx.appUser.create({
        data: {
          name: name.trim(),
          email: email.toLowerCase(),
          passwordHash,
          role: tenantId ? "MERCHANT" : "CUSTOMER",
          tenantId,
        },
        select: { id: true, name: true, role: true },
      });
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
    let u = await db.appUser.findUnique({ where: { email } });
    if (
      !u ||
      !(await bcrypt.compare(String(req.body.password || ""), u.passwordHash))
    )
      fail("Invalid email or password", 401);
    let oldCart = await cart(req);
    await new Promise((ok, no) =>
      req.session.regenerate((e) => (e ? no(e) : ok())),
    );
    req.session.user = {
      id: Number(u.id),
      name: u.name,
      email: u.email,
      role: u.role,
      tenantId: u.tenantId,
    };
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
  route(async (req, res) => {
    let cached = await redis.get("categories");
    let names = cached
      ? JSON.parse(cached)
      : (await db.$queryRaw`SELECT DISTINCT category FROM products`).map(
          (r) => r.category,
        );
    if (!cached)
      await redis.set("categories", JSON.stringify(names), { EX: 600 });
    let all = [
      ...new Set([...names, ...(await redis.sMembers("categories:extra"))]),
    ].sort();
    res.json(all.map((name) => ({ id: name, name })));
  }),
);

app.get(
  "/api/products",
  route(async (req, res) => {
    let where = { isActive: true, store: visibleStore };
    if (req.query.q) {
      let result = await elastic("vendora-products/_search", "POST", {
        size: PAGE_MAX,
        query: {
          multi_match: {
            query: String(req.query.q),
            fields: ["name^2", "category", "sku"],
          },
        },
      });
      where.id = { in: result.hits.hits.map((h) => BigInt(h._id)) };
    }
    if (req.query.category) where.category = String(req.query.category);
    if (req.query.store) where.storeId = Number(req.query.store);
    let rows = await db.product.findMany({
      where,
      include: { store: true },
      orderBy: { id: "desc" },
      ...page(req),
    });
    res.json(rows.map(productDTO));
  }),
);

app.get(
  "/api/products/:id",
  route(async (req, res) => {
    let p = await db.product.findFirst({
      where: { id: id(req.params.id), isActive: true, store: visibleStore },
      include: { store: true },
    });
    if (!p) fail("Product not found", 404);
    logEvent(req, {
      tenantId: p.tenantId,
      storeId: p.storeId,
      eventType: "product_view",
      productId: p.id,
    });
    res.json(productDTO(p));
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
      !Number.isSafeInteger(productId) ||
      !Number.isInteger(quantity) ||
      quantity < 0 ||
      quantity > 1000
    )
      fail("Invalid quantity");
    let p = await db.product.findFirst({
      where: { id: BigInt(productId), isActive: true, store: visibleStore },
      include: { store: true },
    });
    if (!p || p.stockQty < quantity)
      fail("Product unavailable or insufficient stock");
    let items = (await cart(req)).filter((i) => i.productId !== productId);
    if (quantity)
      items.push({
        productId,
        quantity,
        name: p.title,
        price: p.price,
        currency: p.store.currency,
        category: p.category,
        storeId: p.storeId,
        storeName: p.store.name,
      });
    await redis.set(cartKey(req), JSON.stringify(items), { EX: 86400 });
    logEvent(req, {
      tenantId: p.tenantId,
      storeId: p.storeId,
      eventType: quantity ? "add_to_cart" : "remove_from_cart",
      productId: p.id,
      properties: { quantity },
    });
    res.json(items);
  }),
);

const checkoutResult = (request) => ({
  id: request.id,
  orders: request.orders.map((o) => orderDTO({ ...o.order, checkout: o })),
});
const findCheckout = (appUserId, requestKey) =>
  db.appCheckoutRequest.findUnique({
    where: { appUserId_requestKey: { appUserId, requestKey } },
    include: { orders: { include: { order: { include: orderInclude } } } },
  });

app.post(
  "/api/checkout",
  route(async (req, res) => {
    let user = auth(req),
      { address, requestKey, city, country } = req.body,
      appUserId = BigInt(user.id);
    country = String(country || COUNTRY).toUpperCase();
    if (
      typeof address !== "string" ||
      address.trim().length < 8 ||
      typeof requestKey !== "string" ||
      requestKey.length > 100 ||
      requestKey.length < 16 ||
      !/^[A-Z]{2}$/.test(country) ||
      (city !== undefined && (typeof city !== "string" || city.length > 80))
    )
      fail("Address, country and checkout key required");
    let existing = await findCheckout(appUserId, requestKey);
    if (existing) return res.json(checkoutResult(existing));
    let items = await cart(req);
    if (!items.length) fail("Your cart is empty");
    items = [...items].sort((a, b) => a.productId - b.productId);

    let checkoutId;
    try {
      checkoutId = await db.$transaction(async (tx) => {
        let request = await tx.appCheckoutRequest.create({
          data: { appUserId, requestKey },
        });
        let products = await tx.product.findMany({
          where: {
            id: { in: items.map((i) => BigInt(i.productId)) },
            isActive: true,
            store: visibleStore,
          },
          include: { store: true },
        });
        let byId = new Map(products.map((p) => [Number(p.id), p])),
          groups = new Map();
        for (let item of items) {
          let p = byId.get(item.productId);
          if (!p) fail("Product unavailable");
          let changed = await tx.product.updateMany({
            where: { id: p.id, stockQty: { gte: item.quantity } },
            data: { stockQty: { decrement: item.quantity } },
          });
          if (!changed.count) fail("Insufficient stock for " + p.title);
          if (!groups.has(p.storeId))
            groups.set(p.storeId, { store: p.store, lines: [] });
          groups.get(p.storeId).lines.push({ p, quantity: item.quantity });
        }
        let [firstName, ...rest] = user.name.trim().split(/\s+/),
          now = new Date();
        for (let storeId of [...groups.keys()].sort((a, b) => a - b)) {
          let { store, lines } = groups.get(storeId);

          let customer = await tx.customer.upsert({
            where: { storeId_email: { storeId, email: user.email } },
            update: {},
            create: {
              tenantId: store.tenantId,
              storeId,
              email: user.email,
              firstName: firstName.slice(0, 60),
              lastName: (rest.join(" ") || "-").slice(0, 60),
              city: city?.trim() || null,
              countryCode: country,
              createdAt: now,
            },
          });

          await tx.$executeRaw`INSERT IGNORE INTO app_store_order_seq (store_id, next_seq) VALUES (${storeId}, 1)`;
          let [{ next_seq }] = await tx.$queryRaw`
            SELECT next_seq FROM app_store_order_seq WHERE store_id = ${storeId} FOR UPDATE`;
          let seq = Number(next_seq);
          await tx.$executeRaw`UPDATE app_store_order_seq SET next_seq = ${seq + 1} WHERE store_id = ${storeId}`;
          let rows = lines.map(({ p, quantity }) => ({
            tenantId: store.tenantId,
            productId: p.id,
            quantity,
            unitPrice: p.price,
            lineTotal: money(cents(p.price) * quantity),
          }));
          let subtotal = lines.reduce(
              (s, { p, quantity }) => s + cents(p.price) * quantity,
              0,
            ),
            itemCount = lines.reduce((s, l) => s + l.quantity, 0);
          if (itemCount > 65535) fail("Too many items in one order");
          let order = await tx.order.create({
            data: {
              tenantId: store.tenantId,
              storeId,
              customerId: customer.id,
              orderNumber:
                "S" +
                String(storeId).padStart(3, "0") +
                "-" +
                String(seq).padStart(8, "0"),
              status: "pending",
              channel: "web",
              currency: store.currency,
              subtotal: money(subtotal),
              shippingFee: "0.00",
              discount: "0.00",
              total: money(subtotal),
              itemCount,
              shippingCity: city?.trim() || null,
              shippingCountry: country,
              createdAt: now,
              updatedAt: now,
              items: { create: rows },
            },
          });
          await tx.appCheckoutOrder.create({
            data: {
              orderId: order.id,
              checkoutId: request.id,
              tenantId: store.tenantId,
            },
          });
        }
        return request.id;
      });
    } catch (e) {
      if (e.code === "P2002") {
        let again = await findCheckout(appUserId, requestKey);
        if (again) return res.json(checkoutResult(again));
      }
      throw e;
    }
    await redis.del(cartKey(req));
    let result = await db.appCheckoutRequest.findUnique({
      where: { id: checkoutId },
      include: { orders: { include: { order: { include: orderInclude } } } },
    });
    for (let o of result.orders)
      logEvent(req, {
        tenantId: o.order.tenantId,
        storeId: o.order.storeId,
        customerId: o.order.customerId,
        eventType: "order_placed",
        orderId: o.order.id,
      });
    res.json(checkoutResult(result));
  }),
);

app.get(
  "/api/orders",
  route(async (req, res) => {
    let u = auth(req);
    let rows = await db.appCheckoutOrder.findMany({
      where: { checkout: { appUserId: BigInt(u.id) } },
      include: { order: { include: orderInclude } },
      orderBy: { orderId: "desc" },
      ...page(req, 50),
    });
    res.json(rows.map((r) => orderDTO(r.order)));
  }),
);

app.post(
  "/api/orders/:id/cancel",
  route(async (req, res) => {
    let u = auth(req),
      orderId = id(req.params.id);
    await db.$transaction(async (tx) => {
      let changed = await tx.order.updateMany({
        where: {
          id: orderId,
          status: "pending",
          checkout: { is: { checkout: { appUserId: BigInt(u.id) } } },
        },
        data: { status: "cancelled", updatedAt: new Date() },
      });
      if (!changed.count) fail("Only your pending order can be cancelled");
      let items = await tx.orderItem.findMany({
        where: { orderId },
        orderBy: { productId: "asc" },
      });
      for (let i of items)
        await tx.product.update({
          where: { id: i.productId },
          data: { stockQty: { increment: i.quantity } },
        });
    });
    res.json({ ok: true });
  }),
);

app.get(
  "/api/merchant",
  route(async (req, res) => {
    let { store, stores } = await owned(req);
    let [products, orders] = await Promise.all([
      db.product.findMany({
        where: { storeId: store.id, tenantId: store.tenantId },
        orderBy: { id: "desc" },
        ...page(req),
      }),
      db.order.findMany({
        where: { storeId: store.id, tenantId: store.tenantId },
        include: orderInclude,
        orderBy: { id: "desc" },
        ...page(req, 50),
      }),
    ]);
    res.json({
      store: { id: store.id, name: store.name, currency: store.currency },
      stores: stores.map((s) => ({ id: s.id, name: s.name })),
      products: products.map(productDTO),
      orders: orders.map(orderDTO),
    });
  }),
);

app.post(
  "/api/merchant/products",
  route(async (req, res) => {
    let { store } = await owned(req),
      { name, price, stock, sku, id: productId, active = true } = req.body,
      category = req.body.category ?? req.body.categoryId;
    if (category && typeof category === "object") category = category.name;
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 200 ||
      !Number.isFinite(Number(price)) ||
      Number(price) <= 0 ||
      Number(price) >= 1e8 ||
      !Number.isInteger(stock) ||
      stock < 0 ||
      typeof category !== "string" ||
      !category.trim() ||
      category.length > 60 ||
      (sku !== undefined &&
        sku !== "" &&
        (typeof sku !== "string" || sku.length > 40))
    )
      fail("Check product fields");
    let data = {
      title: name.trim(),
      price: Number(price).toFixed(2),
      stockQty: stock,
      category: category.trim(),
      isActive: Boolean(active),
    };
    let p;
    if (productId) {
      let pid = id(productId);
      let count = await db.product.updateMany({
        where: { id: pid, storeId: store.id, tenantId: store.tenantId },
        data,
      });
      if (!count.count) fail("Product not found", 404);
      p = await db.product.findUnique({ where: { id: pid } });
    } else
      p = await db.product.create({
        data: {
          ...data,
          tenantId: store.tenantId,
          storeId: store.id,
          sku: sku?.trim() || "APP-" + Date.now().toString(36).toUpperCase(),
          createdAt: new Date(),
        },
      });
    await indexProduct(p);
    await redis.del("categories");
    res.json(productDTO(p));
  }),
);

app.post(
  "/api/merchant/orders/:id",
  route(async (req, res) => {
    let { store } = await owned(req),
      status = String(req.body.status || "").toLowerCase(),
      orderId = id(req.params.id),
      previous = {
        shipped: ["pending", "paid", "fulfilled"],
        delivered: ["shipped"],
      }[status];
    if (!previous) fail("Invalid status");
    await db.$transaction(async (tx) => {
      let result = await tx.order.updateMany({
        where: {
          id: orderId,
          storeId: store.id,
          tenantId: store.tenantId,
          status: { in: previous },
        },
        data: { status, updatedAt: new Date() },
      });
      if (!result.count) fail("Order not found or invalid transition");
      if (status === "delivered") {
        let order = await tx.order.findUnique({ where: { id: orderId } });
        let captured = await tx.payment.count({
          where: { orderId, status: "captured" },
        });
        if (!captured)
          await tx.payment.create({
            data: {
              tenantId: order.tenantId,
              orderId,
              provider: "cod",
              status: "captured",
              amount: order.total,
              currency: order.currency,
              createdAt: new Date(),
            },
          });
      }
    });
    res.json({ ok: true });
  }),
);

app.get(
  "/api/admin/stores",
  route(async (req, res) => {
    auth(req, "ADMIN");
    let stores = await db.store.findMany({
      include: { tenant: true, approval: true },
      orderBy: { id: "asc" },
      ...page(req, 100),
    });
    let merchants = await db.appUser.findMany({
      where: { tenantId: { in: [...new Set(stores.map((s) => s.tenantId))] } },
      select: { tenantId: true, email: true },
    });
    let email = new Map(merchants.map((m) => [m.tenantId, m.email]));
    res.json(
      stores.map((s) => ({
        id: s.id,
        name: s.name,
        status: storeStatus(s),
        owner: {
          name: s.tenant.name,
          email: email.get(s.tenantId) || "kit tenant #" + s.tenantId,
        },
      })),
    );
  }),
);

app.post(
  "/api/admin/stores/:id",
  route(async (req, res) => {
    auth(req, "ADMIN");
    let status = req.body.status,
      storeId = Number(req.params.id);
    if (!["APPROVED", "SUSPENDED", "REJECTED"].includes(status))
      fail("Invalid status");
    if (!(await db.store.findUnique({ where: { id: storeId } })))
      fail("Store not found", 404);
    res.json(
      await db.appStoreApproval.upsert({
        where: { storeId },
        update: { status },
        create: { storeId, status },
      }),
    );
  }),
);

app.post(
  "/api/admin/categories",
  route(async (req, res) => {
    auth(req, "ADMIN");
    let name = String(req.body.name || "").trim();
    if (!name || name.length > 60) fail("Name required (60 characters max)");
    await redis.sAdd("categories:extra", name);
    res.json({ id: name, name });
  }),
);

app.use(express.static("dist"));
app.use((e, req, res, next) => {
  console.error(e.message);
  let duplicate =
    e.code === "P2002" ||
    (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002");
  res.status(e.status || (duplicate ? 409 : 500)).json({
    error: e.status
      ? e.message
      : duplicate
        ? "Already exists or duplicate request"
        : "Service error. Check server logs.",
  });
});
app.listen(process.env.PORT || 3001, "127.0.0.1", () =>
  console.log("Vendora API ready on http://localhost:3001"),
);
