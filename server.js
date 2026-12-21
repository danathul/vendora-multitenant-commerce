import "dotenv/config";
import crypto from "node:crypto";
import express from "express";
import session from "express-session";
import { RedisStore } from "connect-redis";
import { createClient } from "redis";
import { Prisma, PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { runTx } from "./lib/transactions.js";
import { managementRoutes } from "./lib/management.js";
import { performanceLab } from "./lib/performance-lab.js";
import { opsRoutes, timeRequest } from "./lib/ops.js";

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
app.use(timeRequest);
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

// A blocked user is signed out at the next request, not only at the next sign-in.
app.use("/api", async (req, res, next) => {
  try {
    if (!req.session.user) return next();
    let u = await db.appUser.findUnique({
      where: { id: BigInt(req.session.user.id) },
      select: { status: true },
    });
    if (u?.status === "ACTIVE") return next();
    req.session.destroy(() =>
      res.status(401).json({ error: "This account is blocked" }),
    );
  } catch (e) {
    next(e);
  }
});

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
    include: { profile: true },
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
  image: p.image?.imageUrl,
  currency: p.store?.currency,
  store: p.store
    ? {
        id: p.store.id,
        name: p.store.name,
        description: p.store.profile?.description,
        logo: p.store.profile?.logoUrl,
      }
    : undefined,
});
const productInclude = { store: { include: { profile: true } }, image: true };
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
  shippingAddress: o.checkout?.checkout?.shippingAddress,
  shippingCity: o.shippingCity,
  items: (o.items || []).map((i) => ({
    id: i.id,
    quantity: i.quantity,
    price: i.unitPrice,
    product: { id: i.productId, name: i.product?.title },
  })),
});
const orderInclude = {
  store: true,
  checkout: { include: { checkout: true } },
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
  const started = performance.now();
  res.on("finish", () => {
    elastic("vendora-events/_doc", "POST", {
      "@timestamp": new Date().toISOString(),
      method: req.method,
      path: req.path,
      status: res.statusCode,
      ms: Math.round(performance.now() - started),
      userId: req.session?.user?.id,
      role: req.session?.user?.role,
      // who and which store: Kibana filters on these (UC-14)
      tenantId: req.session?.user?.tenantId || undefined,
      storeId: Number(req.query.store) || undefined,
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
    let user = await runTx(db, "register", async (tx) => {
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
    if (u.status !== "ACTIVE") fail("This account is blocked", 403);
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
      ...new Set([
        ...names,
        ...(await db.appCategory.findMany()).map((c) => c.name),
      ]),
    ].sort();
    res.json(all.map((name) => ({ id: name, name })));
  }),
);

// Ids of the best matches, best first. From Elasticsearch if it answers, else from MySQL's
// FULLTEXT index (sql/t02_indexes.sql), so search also works without Elasticsearch.
const searchProducts = async (text) => {
  try {
    let result = await elastic("vendora-products/_search", "POST", {
      size: PAGE_MAX,
      query: {
        multi_match: { query: text, fields: ["name^2", "category", "sku"] },
      },
    });
    return result.hits.hits.map((h) => BigInt(h._id));
  } catch {
    let words = text.match(/[\p{L}\p{N}]+/gu) || [];
    if (!words.length) return [];
    let match = words.map((w) => `+${w}*`).join(" ");
    let rows = await db.$queryRaw`
      SELECT id FROM products WHERE MATCH(title) AGAINST(${match} IN BOOLEAN MODE)
      ORDER BY MATCH(title) AGAINST(${match} IN BOOLEAN MODE) DESC, id DESC LIMIT ${PAGE_MAX}`;
    return rows.map((r) => BigInt(r.id));
  }
};
const PRODUCT_SORT = {
  low: [{ price: "asc" }, { id: "desc" }],
  high: [{ price: "desc" }, { id: "desc" }],
  name: [{ title: "asc" }, { id: "desc" }],
};

app.get(
  "/api/products",
  route(async (req, res) => {
    let where = { isActive: true, store: visibleStore },
      order = PRODUCT_SORT[req.query.sort],
      found;
    if (req.query.q) {
      found = await searchProducts(String(req.query.q).slice(0, 100));
      where.id = { in: found };
    }
    if (req.query.ids !== undefined)
      where.id = {
        in: String(req.query.ids)
          .split(",")
          .filter(Boolean)
          .slice(0, PAGE_MAX)
          .map(id),
      };
    let [min, max] = [req.query.min, req.query.max].map((v) =>
      v && Number(v) >= 0 ? Number(v) : undefined,
    );
    if (min !== undefined || max !== undefined)
      where.price = { gte: min, lte: max };
    if (req.query.category) where.category = String(req.query.category);
    if (req.query.store) where.storeId = Number(req.query.store);
    let rows = await db.product.findMany({
      where,
      include: productInclude,
      orderBy: order || { id: "desc" },
      ...(found && !order ? {} : page(req)),
    });
    if (found && !order) {
      // no order chosen: the best match first
      let { skip, take } = page(req),
        place = new Map(found.map((x, n) => [x, n]));
      rows.sort((a, b) => place.get(a.id) - place.get(b.id));
      rows = rows.slice(skip, skip + take);
    }
    res.json(rows.map(productDTO));
  }),
);

app.get(
  "/api/products/:id",
  route(async (req, res) => {
    let p = await db.product.findFirst({
      where: { id: id(req.params.id), isActive: true, store: visibleStore },
      include: productInclude,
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
      address.trim().length > 300 ||
      typeof requestKey !== "string" ||
      requestKey.length > 100 ||
      requestKey.length < 16 ||
      !/^[A-Z]{2}$/.test(country) ||
      (city !== undefined && (typeof city !== "string" || city.length > 80))
    )
      fail("Address, country and checkout key required");
    // The unique request insert below arbitrates concurrent clicks. Only
    // replays (empty cart or duplicate key) need to load an existing order.
    let items = await cart(req);
    if (!items.length) {
      const existing = await findCheckout(appUserId, requestKey);
      if (existing) return res.json(checkoutResult(existing));
      fail("Your cart is empty");
    }
    items = [...items].sort((a, b) => a.productId - b.productId);

    let result;
    try {
      result = await runTx(db, "checkout", async (tx) => {
        let request = await tx.appCheckoutRequest.create({
          data: { appUserId, requestKey, shippingAddress: address.trim() },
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
          if (!groups.has(p.storeId))
            groups.set(p.storeId, { store: p.store, lines: [] });
          groups.get(p.storeId).lines.push({ p, quantity: item.quantity });
        }
        let storeIds = [...groups.keys()].sort((a, b) => a - b),
          [firstName, ...rest] = user.name.trim().split(/\s+/),
          now = new Date();

        // Lock order, the same in every transaction: customers (store id), products
        // (product id), order counters (store id). The rows many buyers share come last,
        // so their locks are held for the shortest time.
        for (let storeId of storeIds) {
          let { store } = groups.get(storeId);
          groups.get(storeId).customer = await tx.customer.upsert({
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
        }
        // Before order_items: its foreign key takes a shared lock on the product row, and two
        // buyers upgrading that lock to exclusive would deadlock.
        for (let item of items) {
          let changed = await tx.product.updateMany({
            where: {
              id: BigInt(item.productId),
              stockQty: { gte: item.quantity },
            },
            data: { stockQty: { decrement: item.quantity } },
          });
          if (!changed.count)
            fail("Insufficient stock for " + byId.get(item.productId).title);
        }
        const orders = [];
        for (let storeId of storeIds) {
          let { store, lines, customer } = groups.get(storeId);

          // The upsert holds the counter lock until commit. A new store
          // issues number 1 and leaves 2 as the next available number.
          await tx.$executeRaw`
            INSERT INTO app_store_order_seq (store_id, next_seq) VALUES (${storeId}, 2)
            ON DUPLICATE KEY UPDATE next_seq = next_seq + 1`;
          const [{ next_seq }] = await tx.$queryRaw`
            SELECT next_seq FROM app_store_order_seq WHERE store_id = ${storeId} FOR UPDATE`;
          const seq = Number(next_seq) - 1;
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
            include: { items: { orderBy: { id: "asc" } } },
          });
          const link = {
            orderId: order.id,
            checkoutId: request.id,
            tenantId: store.tenantId,
          };
          // Reuse the transaction snapshot and generated IDs. The response is
          // sent only after commit. Replays still read the persisted order.
          orders.push({
            ...link,
            order: {
              ...order,
              store,
              items: order.items.map((item) => ({
                ...item,
                product: byId.get(Number(item.productId)),
              })),
            },
          });
        }
        // All link IDs are already known. Batch them without a read-back.
        await tx.appCheckoutOrder.createMany({
          data: orders.map(({ orderId, checkoutId, tenantId }) => ({
            orderId, checkoutId, tenantId,
          })),
        });
        return { id: request.id, orders };
      });
    } catch (e) {
      if (e.code === "P2002") {
        let again = await findCheckout(appUserId, requestKey);
        if (again) return res.json(checkoutResult(again));
      }
      throw e;
    }
    await redis.del(cartKey(req));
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
    await runTx(db, "cancel", async (tx) => {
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
      // same order as checkout (product id), so the two can never wait in a circle
      for (let i of items)
        await tx.product.updateMany({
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
    // one REPEATABLE READ snapshot: orders, their items and the stock belong together
    let [products, orders] = await db.$transaction(
      [
        db.product.findMany({
          where: { storeId: store.id, tenantId: store.tenantId },
          include: { image: true },
          orderBy: { id: "desc" },
          ...page(req),
        }),
        db.order.findMany({
          where: { storeId: store.id, tenantId: store.tenantId },
          include: orderInclude,
          // the order of idx_orders_store_created: 50 index entries, no sort
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          ...page(req, 50),
        }),
      ],
      { isolationLevel: "RepeatableRead" },
    );
    res.json({
      store: {
        id: store.id,
        name: store.name,
        currency: store.currency,
        description: store.profile?.description || "",
        logo: store.profile?.logoUrl || "",
      },
      stores: stores.map((s) => ({ id: s.id, name: s.name })),
      products: products.map(productDTO),
      orders: orders.map(orderDTO),
    });
  }),
);

// Only a web address is stored; the browser loads the picture from there.
const imageUrl = (value) => {
  let text = String(value || "").trim();
  if (!text) return null;
  if (text.length > 500 || !/^https:\/\/[^\s"'<>]+$/.test(text))
    fail("Picture: an address that starts with https://");
  return text;
};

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
    // not sent: the picture stays; sent empty: it is removed
    let image =
      req.body.image === undefined ? undefined : imageUrl(req.body.image);
    let data = {
      title: name.trim(),
      price: Number(price).toFixed(2),
      stockQty: stock,
      category: category.trim(),
      isActive: Boolean(active),
    };
    let p;
    if (productId) {
      let mine = {
          id: id(productId),
          storeId: store.id,
          tenantId: store.tenantId,
        },
        { expected } = req.body;
      if (!(await db.product.findFirst({ where: mine })))
        fail("Product not found", 404);
      if (
        !expected ||
        !Number.isInteger(expected.stock) ||
        !Number.isFinite(Number(expected.price))
      )
        fail("Send the values the form was opened with (expected)");
      // "expected" is what the merchant saw. The other fields work like a version number: if
      // someone changed them since, no row matches. The stock is not compared, because sales
      // change it all the time: the database applies the difference to the current value.
      let change = stock - expected.stock;
      let count = await db.product.updateMany({
        where: {
          ...mine,
          title: String(expected.name),
          category: String(expected.category),
          price: Number(expected.price).toFixed(2),
          isActive: Boolean(expected.active),
          ...(change < 0 && { stockQty: { gte: -change } }),
        },
        data: { ...data, stockQty: { increment: change } },
      });
      p = await db.product.findUnique({ where: { id: mine.id } });
      if (!count.count)
        fail(
          change < 0 && p.stockQty < -change
            ? `Only ${p.stockQty} left in stock`
            : "Someone else changed this product. Reload and try again",
          409,
        );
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
    if (image)
      await db.appProductImage.upsert({
        where: { productId: p.id },
        update: { imageUrl: image },
        create: { productId: p.id, imageUrl: image },
      });
    else if (image === null)
      await db.appProductImage.deleteMany({ where: { productId: p.id } });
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
    await runTx(db, "order status", async (tx) => {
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

const tools = { db, redis, elastic, route, auth, fail, id, page, owned };
managementRoutes(app, {
  ...tools,
  imageUrl,
  orderInclude,
  orderDTO,
  indexProduct,
  COUNTRY,
});
opsRoutes(app, tools);
performanceLab(app, tools);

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
  console.log(
    `Vendora API ready on http://localhost:${process.env.PORT || 3001}`,
  ),
);
