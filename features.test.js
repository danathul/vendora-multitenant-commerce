// The use cases of the SRS beyond checkout, against a running, seeded API on a TEST database:
//   INTEGRATION=1 node --test features.test.js          (API=http://host:port/api to change it)
import test from "node:test";
import assert from "node:assert/strict";

const API = process.env.API || "http://localhost:3001/api";
const PASSWORD = "VendoraDemo2026!"; // the seed's development-only password
const skip = { skip: !process.env.INTEGRATION };
const tag = Date.now().toString(36);

const client = () => {
  let cookie = "";
  return async (path, method = "GET", body) => {
    let r = await fetch(API + path, {
      method,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.headers.get("set-cookie"))
      cookie = r.headers.get("set-cookie").split(";")[0];
    return { status: r.status, data: await r.json() };
  };
};
const signIn = async (email) => {
  let c = client(),
    r = await c("/login", "POST", { email, password: PASSWORD });
  assert.equal(r.status, 200, email);
  return c;
};
const register = async (name, storeName) => {
  let email = `${name}-${tag}@vendora.test`,
    r = await client()("/register", "POST", {
      name,
      email,
      password: PASSWORD,
      storeName,
    });
  assert.equal(r.status, 200);
  return { id: r.data.id, email };
};

test("UC-01/02 browse: sort, price range, store, search", skip, async () => {
  let c = client(),
    prices = async (q) =>
      (await c("/products?limit=50&" + q)).data.map((p) => Number(p.price));
  let low = await prices("sort=low"),
    high = await prices("sort=high");
  assert.deepEqual(
    low,
    [...low].sort((a, b) => a - b),
  );
  assert.deepEqual(
    high,
    [...high].sort((a, b) => b - a),
  );
  let between = await prices("min=20&max=30");
  assert.ok(between.length && between.every((p) => p >= 20 && p <= 30));
  let [any] = (await c("/products?limit=1&store=2")).data;
  assert.equal(any.storeId, 2);
  let word = any.name.split(" ").findLast((w) => /^[a-z]{4,}$/i.test(w)),
    found = await c("/products?q=" + encodeURIComponent(word));
  assert.equal(found.status, 200);
  assert.ok(found.data.length);
  assert.ok(
    found.data.every((p) => p.name.toLowerCase().includes(word.toLowerCase())),
  );
  // characters with a meaning in MySQL's boolean search must not break it
  for (let q of ['+-*"(', "'; DROP TABLE x", "a@b", "%"])
    assert.equal(
      (await c("/products?q=" + encodeURIComponent(q))).status,
      200,
      q,
    );
});

test("UC-06 profile and addresses belong to one user", skip, async () => {
  let a = await signIn((await register("profile-a")).email),
    b = await signIn((await register("profile-b")).email);
  let saved = await a("/profile", "PUT", {
    name: "New Name",
    phone: "+970 599 000 000",
  });
  assert.equal(saved.data.phone, "+970 599 000 000");
  assert.equal((await a("/me")).data.name, "New Name");
  assert.equal(
    (await a("/profile", "PUT", { name: "", phone: "" })).status,
    400,
  );
  let {
    data: {
      addresses: [address],
    },
  } = await a("/profile/addresses", "POST", {
    address: "Rafidia street 5",
    city: "Nablus",
    country: "PS",
  });
  assert.equal(address.city, "Nablus");
  assert.equal(
    (await b("/profile/addresses/" + address.id, "DELETE")).status,
    404,
  );
  assert.equal(
    (await a("/profile/addresses/" + address.id, "DELETE")).data.addresses
      .length,
    0,
  );
  assert.equal((await client()("/profile")).status, 401);
});

test(
  "UC-06 the delivery address reaches the customer and the merchant",
  skip,
  async () => {
    let merchant = await signIn("merchant@vendora.test"),
      buyer = await signIn((await register("buyer")).email);
    let product = (
      await merchant("/merchant/products", "POST", {
        name: "Address test " + tag,
        price: 5,
        stock: 3,
        category: "Home",
        image: "https://example.com/a.jpg",
      })
    ).data;
    await buyer("/cart", "PUT", { productId: product.id, quantity: 1 });
    let r = await buyer("/checkout", "POST", {
      address: "Rafidia street 5",
      city: "Nablus",
      requestKey: crypto.randomUUID(),
    });
    assert.equal(r.status, 200);
    let mine = (await buyer("/orders")).data[0];
    assert.equal(mine.shippingAddress, "Rafidia street 5");
    let seen = (await merchant("/merchant")).data.orders.find(
      (o) => o.id === mine.id,
    );
    assert.equal(seen.shippingAddress, "Rafidia street 5");
    let shown = (await buyer("/products/" + product.id)).data;
    assert.equal(shown.image, "https://example.com/a.jpg");
    assert.equal(
      (
        await merchant("/merchant/products", "POST", {
          name: "x",
          price: 5,
          stock: 3,
          category: "Home",
          image: "javascript:alert(1)",
        })
      ).status,
      400,
    );
  },
);

test("UC-11 sales by period and status", skip, async () => {
  let m = await signIn("merchant2@vendora.test"),
    url = "/merchant/sales?from=2026-08-01&to=2026-08-31",
    all = (await m(url)).data;
  assert.ok(all.orderCount > 0);
  assert.equal(
    all.orderCount,
    all.totals
      .filter((t) => !["CANCELLED", "REFUNDED"].includes(t.status))
      .reduce((s, t) => s + t.orders, 0),
  );
  let shipped = (await m(url + "&status=shipped")).data.orders;
  assert.ok(shipped.every((o) => o.status === "SHIPPED" && o.storeId === 2));
  assert.ok(shipped.every((o) => o.createdAt.startsWith("2026-08")));
  for (let bad of [
    "from=2026-09-02&to=2026-09-01",
    "from=2020-01-01&to=2026-01-01",
    "from=1",
    "status=x",
  ])
    assert.equal((await m("/merchant/sales?" + bad)).status, 400, bad);
  assert.equal((await m("/merchant/sales?store=1")).status, 404);
});

test(
  "UC-09/12 a new store waits for approval, then has a profile",
  skip,
  async () => {
    let owner = await register("owner", "Shop " + tag),
      m = await signIn(owner.email),
      admin = await signIn("admin@vendora.test");
    assert.equal((await m("/merchant")).status, 403);
    let all = [];
    for (let p = 1; all.length === (p - 1) * 100; p++)
      all.push(...(await admin("/admin/stores?page=" + p)).data);
    let store = all.find((s) => s.name === "Shop " + tag);
    assert.equal(store.status, "PENDING");
    await admin("/admin/stores/" + store.id, "POST", { status: "APPROVED" });
    assert.equal((await m("/merchant")).status, 200);
    await m("/merchant/store", "PUT", {
      description: "Hand made",
      logo: "https://example.com/l.png",
    });
    assert.equal((await m("/merchant")).data.store.description, "Hand made");
  },
);

test("UC-13 categories: add, rename, remove", skip, async () => {
  let admin = await signIn("admin@vendora.test"),
    m = await signIn("merchant@vendora.test"),
    name = "Cat " + tag,
    path = (n) => "/admin/categories/" + encodeURIComponent(n);
  let names = async () => (await admin("/categories")).data.map((c) => c.name);
  await admin("/admin/categories", "POST", { name });
  assert.ok((await names()).includes(name));
  let product = (
    await m("/merchant/products", "POST", {
      name: "Cat product",
      price: 5,
      stock: 1,
      category: name,
    })
  ).data;
  assert.equal((await admin(path(name), "DELETE")).status, 409);
  let renamed = await admin(path(name), "PUT", { name: name + " b" });
  assert.equal(renamed.data.products, 1);
  assert.equal(
    (await m("/products/" + product.id)).data.category.name,
    name + " b",
  );
  assert.ok(!(await names()).includes(name));
  await admin("/admin/categories", "POST", { name: name + " c" });
  assert.equal((await admin(path(name + " c"), "DELETE")).status, 200);
  assert.ok(!(await names()).includes(name + " c"));
  assert.equal((await m(path(name + " b"), "DELETE")).status, 403);
});

test(
  "Admin: a blocked user is signed out at once and cannot return",
  skip,
  async () => {
    let admin = await signIn("admin@vendora.test"),
      user = await register("blocked"),
      c = await signIn(user.email);
    let found = (await admin("/admin/users?q=" + user.email)).data;
    assert.equal(found.length, 1);
    assert.ok(!("passwordHash" in found[0]));
    await admin("/admin/users/" + user.id, "POST", { status: "BLOCKED" });
    assert.equal((await c("/orders")).status, 401);
    let again = () =>
      client()("/login", "POST", { email: user.email, password: PASSWORD });
    assert.equal((await again()).status, 403);
    await admin("/admin/users/" + user.id, "POST", { status: "ACTIVE" });
    assert.equal((await again()).status, 200);
    let me = (await admin("/me")).data;
    assert.equal(
      (await admin("/admin/users/" + me.id, "POST", { status: "BLOCKED" }))
        .status,
      400,
    );
    assert.equal((await c("/admin/users")).status, 401);
  },
);

test("UC-14 operations page: admins only", skip, async () => {
  let admin = await signIn("admin@vendora.test"),
    ops = (await admin("/admin/ops")).data;
  assert.equal(ops.checks.length, 9);
  assert.ok(ops.tables.some((t) => t.name === "events"));
  assert.equal(
    (await (await signIn("merchant@vendora.test"))("/admin/ops")).status,
    403,
  );
  let health = (await client()("/health")).data;
  assert.equal(health.mysql, "up");
  assert.equal(health.redis, "up");
});
