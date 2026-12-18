// T04 + T05 against the real API: the code path customers use, not a copy of its SQL.
//
//   node concurrency/checkout_http.mjs            # all tests
//   node concurrency/checkout_http.mjs last100    # one of: last100 mixed edit doubleclick
//
// Needs a running, seeded API on a TEST database: it creates products, customers and orders.
// Set API=http://host:port/api to use another address. Exit code 1 when a rule is broken.
import crypto from "node:crypto";

const API = process.env.API || "http://localhost:3001/api";
const WORKERS = Number(process.env.WORKERS || 8);
const SECONDS = Number(process.env.SECONDS || 8);
const PASSWORD = "VendoraDemo2026!"; // the seed's development-only password
const run = Date.now().toString(36);
let failed = 0;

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
const must = (r, what) => {
  if (r.status !== 200)
    throw Error(`${what}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};
const check = (ok, text) => {
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${text}`);
  if (!ok) failed++;
};
const percentile = (list, p) =>
  list.length
    ? [...list]
        .sort((a, b) => a - b)
        [Math.min(list.length - 1, Math.floor(list.length * p))].toFixed(0)
    : "-";
const login = async (email) => {
  let c = client();
  must(await c("/login", "POST", { email, password: PASSWORD }), "login");
  return c;
};
const customer = async (n) => {
  let email = `load-${run}-${n}@vendora.test`;
  must(
    await client()("/register", "POST", {
      name: "Load Tester",
      email,
      password: PASSWORD,
    }),
    "register",
  );
  return login(email);
};

const merchants = [
  await login("merchant@vendora.test"),
  await login("merchant2@vendora.test"),
];
let customers = [];
let made = 0;
const product = async (merchant, stock) =>
  must(
    await merchants[merchant]("/merchant/products", "POST", {
      name: `Concurrency test ${run} #${++made}`,
      category: "Test",
      price: 10,
      stock,
      sku: `T-${run}-${made}`,
    }),
    "create product",
  );
const stockOf = async (p) =>
  must(await client()("/products/" + p.id), "read stock").stock;
const buy = async (c, products) => {
  for (let p of products)
    must(await c("/cart", "PUT", { productId: p.id, quantity: 1 }), "cart");
  return c("/checkout", "POST", {
    address: "Concurrency test street 1",
    country: "PS",
    requestKey: crypto.randomUUID(),
  });
};

const tests = {
  // T04: 320 attempts at 100 units. Exactly 100 may succeed and the stock must end at 0.
  async last100() {
    let p = await product(0, 100),
      left = 320,
      sold = 0,
      soldOut = 0,
      errors = 0,
      started = performance.now();
    await Promise.all(
      customers.map(async (c) => {
        while (left-- > 0) {
          let r = await buy(c, [p]).catch((e) =>
            /insufficient stock/.test(e.message)
              ? { status: 400 }
              : { status: 500 },
          );
          if (r.status === 200) sold++;
          else if (r.status === 400) soldOut++;
          else errors++;
        }
      }),
    );
    let s = (performance.now() - started) / 1000,
      stock = await stockOf(p);
    console.log(
      `  sold=${sold} sold_out=${soldOut} errors=${errors} stock_left=${stock} (${(320 / s).toFixed(0)} attempts/s)`,
    );
    check(
      sold === 100 && stock === 0,
      "100 units: exactly 100 orders, stock 0",
    );
    check(errors === 0, "no request failed with a server error");
  },

  // T05: checkout and cancel on the same 5 products of 2 stores, carts filled in random order.
  async mixed() {
    let products = [];
    for (let i = 0; i < 5; i++) products.push(await product(i % 2, 100000));
    let orders = 0,
      cancelled = 0,
      errors = {},
      times = [],
      end = performance.now() + SECONDS * 1000;
    const timed = async (fn) => {
      let t = performance.now(),
        r = await fn();
      times.push(performance.now() - t);
      if (r.status !== 200) {
        let k = `HTTP ${r.status} ${r.data.error}`;
        errors[k] = (errors[k] || 0) + 1;
      }
      return r;
    };
    await Promise.all(
      customers.map(async (c) => {
        while (performance.now() < end) {
          let basket = [...products].sort(() => Math.random() - 0.5);
          for (let p of basket)
            must(
              await c("/cart", "PUT", { productId: p.id, quantity: 1 }),
              "cart",
            );
          let r = await timed(() =>
            c("/checkout", "POST", {
              address: "Concurrency test street 1",
              country: "PS",
              requestKey: crypto.randomUUID(),
            }),
          );
          if (r.status !== 200) continue;
          orders++;
          // cancel both store orders of every checkout, at the same time
          let done = await Promise.all(
            r.data.orders.map((o) =>
              timed(() => c(`/orders/${o.id}/cancel`, "POST")),
            ),
          );
          cancelled += done.filter((d) => d.status === 200).length;
          if (done.some((d) => d.status !== 200)) c.broken = true;
        }
      }),
    );
    let stocks = [];
    for (let p of products) stocks.push(await stockOf(p));
    console.log(
      `  checkouts=${orders} cancels=${cancelled} per_s=${((orders + cancelled) / SECONDS).toFixed(0)} p50=${percentile(times, 0.5)}ms p95=${percentile(times, 0.95)}ms`,
    );
    for (let [k, n] of Object.entries(errors)) console.log(`  ${n} x ${k}`);
    check(!Object.keys(errors).length, "no checkout or cancel failed");
    if (cancelled === orders * 2)
      check(
        stocks.every((s) => s === 100000),
        `every cancel put its stock back (${stocks.join(", ")})`,
      );
  },

  // T04: a merchant saves the product form while customers buy. No sale may be lost.
  async edit() {
    let p = await product(0, 1000),
      sold = 0,
      saved = 0;
    // the form was opened when the stock was 1000; meanwhile 20 units are sold
    let form = must(await merchants[0]("/merchant"), "dashboard").products.find(
      (x) => x.id === p.id,
    );
    await Promise.all(
      customers.slice(0, 4).map(async (c) => {
        for (let i = 0; i < 5; i++)
          if ((await buy(c, [p])).status === 200) sold++;
      }),
    );
    let r = await merchants[0]("/merchant/products", "POST", {
      ...form,
      price: 12,
      expected: {
        name: form.name,
        price: form.price,
        stock: form.stock,
        category: form.category.name,
        active: form.active,
      },
    });
    if (r.status === 200) saved++;
    let stock = await stockOf(p);
    console.log(
      `  sold=${sold}, then the merchant saved a new price: HTTP ${r.status}, stock=${stock}`,
    );
    check(stock === 1000 - sold, "the save did not overwrite the sold units");

    // two people edit the same product from the same starting point: the second must be told
    let a = must(await merchants[0]("/merchant"), "dashboard").products.find(
      (x) => x.id === p.id,
    );
    let expected = {
      name: a.name,
      price: a.price,
      stock: a.stock,
      category: a.category.name,
      active: a.active,
    };
    let both = await Promise.all(
      [20, 30].map((price) =>
        merchants[0]("/merchant/products", "POST", { ...a, price, expected }),
      ),
    );
    console.log(
      `  two edits of the same version: HTTP ${both.map((b) => b.status).join(" and ")}`,
    );
    check(
      both
        .map((b) => b.status)
        .sort()
        .join() === "200,409",
      "one edit wins, the other gets 409",
    );
  },

  // T04: the customer double-clicks "Place order": same request key, at the same time.
  async doubleclick() {
    let p = await product(0, 50),
      c = customers[0],
      requestKey = crypto.randomUUID();
    must(await c("/cart", "PUT", { productId: p.id, quantity: 1 }), "cart");
    let replies = await Promise.all(
      Array.from({ length: 5 }, () =>
        c("/checkout", "POST", {
          address: "Concurrency test street 1",
          country: "PS",
          requestKey,
        }),
      ),
    );
    let ids = new Set(
      replies.filter((r) => r.status === 200).map((r) => r.data.id),
    );
    let stock = await stockOf(p);
    console.log(
      `  5 clicks: HTTP ${replies.map((r) => r.status).join(",")} stock=${stock}`,
    );
    check(
      ids.size === 1 && stock === 49,
      "5 identical requests made exactly one purchase",
    );
    check(
      replies.every((r) => r.status === 200),
      "every click got the same order back",
    );
  },
};

let wanted = process.argv.slice(2);
for (let [name, test] of Object.entries(tests))
  if (!wanted.length || wanted.includes(name)) {
    console.log(`== ${name}`);
    // new customers for every test, so no cart is left over from the one before
    customers = await Promise.all(
      Array.from({ length: WORKERS }, (_, n) => customer(`${name}-${n}`)),
    );
    await test();
  }
console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
