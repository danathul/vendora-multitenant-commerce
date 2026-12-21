import test from "node:test";
import assert from "node:assert/strict";
const API = process.env.API || "http://localhost:3001/api";
test(
  "checkout splits stores, isolates merchants, and cancels exactly once",
  { skip: !process.env.INTEGRATION },
  async () => {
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
    const customer = client(),
      a = client(),
      b = client();
    for (let [c, email] of [
      [customer, "customer@vendora.test"],
      [a, "merchant@vendora.test"],
      [b, "merchant2@vendora.test"],
    ])
      assert.equal(
        (await c("/login", "POST", { email, password: "VendoraDemo2026!" }))
          .status,
        200,
      );
    const products = (await customer("/products")).data;
    let p = products.find((x) => x.stock > 0),
      q = products.find((x) => x.stock > 0 && x.storeId !== p.storeId);
    assert.ok(q);
    await customer("/cart", "PUT", { productId: p.id, quantity: 1 });
    await customer("/cart", "PUT", { productId: q.id, quantity: 1 });
    let payload = {
      address: "Integration test address",
      country: "PS",
      requestKey: crypto.randomUUID(),
    };
    let purchase = await customer("/checkout", "POST", payload);
    assert.equal(purchase.status, 200);
    const replay = await customer("/checkout", "POST", payload);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.data, purchase.data);
    let orders = (await customer("/orders")).data.filter(
      (o) => o.purchaseId === purchase.data.id,
    );
    assert.equal(orders.length, 2);

    assert.ok(orders.every((o) => /^S\d{3}-\d{8}$/.test(o.orderNumber)));
    assert.equal(purchase.data.orders.length, 2);
    let ma = (await a("/merchant")).data,
      mb = (await b("/merchant")).data;
    assert.ok(ma.orders.every((o) => o.storeId === ma.store.id));
    assert.ok(mb.orders.every((o) => o.storeId === mb.store.id));
    let foreign = mb.products[0];
    assert.equal(
      (
        await a("/merchant/products", "POST", {
          ...foreign,
          name: "Unauthorized edit",
        })
      ).status,
      404,
    );
    for (let order of orders) {
      assert.equal(
        (await customer("/orders/" + order.id + "/cancel", "POST")).status,
        200,
      );
      assert.equal(
        (await customer("/orders/" + order.id + "/cancel", "POST")).status,
        400,
      );
    }
    let after = (await customer("/products")).data;
    assert.equal(after.find((x) => x.id === p.id).stock, p.stock);
    assert.equal(after.find((x) => x.id === q.id).stock, q.stock);
  },
);
