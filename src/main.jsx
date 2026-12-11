import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "./app.css";

const CATEGORY_LOOK = {
  Apparel: ["👕", "#fde7ef", "#f9c9d9"],
  Footwear: ["👟", "#e7f0fe", "#c7dcfb"],
  Electronics: ["🎧", "#e9e8fd", "#cfccfa"],
  Home: ["🕯️", "#fdf1e3", "#f8dcbc"],
  Beauty: ["💄", "#fce8f3", "#f6c8e2"],
  Grocery: ["🫒", "#edf6e4", "#d3eabf"],
  Sports: ["🏀", "#fff0e0", "#fdd6ad"],
  Toys: ["🧸", "#fff6d9", "#fbe6a3"],
  Books: ["📚", "#e6f4f1", "#c3e5de"],
  Jewelry: ["💍", "#f3ecfb", "#dfd0f5"],
  Baby: ["🍼", "#e8f6fb", "#c9e9f5"],
  Garden: ["🌱", "#e9f6ea", "#c8e9cb"],
};
const look = (category) =>
  CATEGORY_LOOK[category] || ["🛍️", "#f1eef6", "#e0d9ec"];

function Tile({ category, size = "" }) {
  const [icon, from, to] = look(category);
  return (
    <div
      className={"tile " + size}
      style={{ background: `linear-gradient(135deg, ${from}, ${to})` }}
      aria-hidden="true"
    >
      <span>{icon}</span>
    </div>
  );
}

const money = (amount, currency) => {
  try {
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency: currency || "USD",
    }).format(Number(amount));
  } catch {
    return Number(amount).toFixed(2) + " " + (currency || "");
  }
};
const totalsByCurrency = (lines) =>
  Object.entries(
    lines.reduce((sum, l) => {
      sum[l.currency] = (sum[l.currency] || 0) + l.amount;
      return sum;
    }, {}),
  )
    .map(([currency, amount]) => money(amount, currency))
    .join(" + ");
const date = (value) =>
  value
    ? new Date(value).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";
const STATUS_TONE = {
  PENDING: "amber",
  PAID: "blue",
  FULFILLED: "blue",
  SHIPPED: "violet",
  DELIVERED: "green",
  CANCELLED: "grey",
  REFUNDED: "grey",
  APPROVED: "green",
  SUSPENDED: "amber",
  REJECTED: "red",
};
const Badge = ({ status }) => (
  <span className={"badge " + (STATUS_TONE[status] || "grey")}>
    {status.charAt(0) + status.slice(1).toLowerCase()}
  </span>
);
const DEMO_ACCOUNTS = [
  ["Customer", "customer@vendora.test"],
  ["Merchant", "merchant@vendora.test"],
  ["Admin", "admin@vendora.test"],
];
const PAGE_SIZE = 24;

function App() {
  const [page, setPage] = useState("Shop"),
    [user, setUser] = useState(null),
    [products, setProducts] = useState([]),
    [more, setMore] = useState(false),
    [productPage, setProductPage] = useState(1),
    [categories, setCategories] = useState([]),
    [cart, setCart] = useState([]),
    [message, setMessage] = useState(null),
    [toast, setToast] = useState(""),
    [query, setQuery] = useState(""),
    [category, setCategory] = useState(""),
    [sort, setSort] = useState("featured"),
    [orders, setOrders] = useState([]),
    [merchant, setMerchant] = useState(null),
    [shop, setShop] = useState(""),
    [stores, setStores] = useState([]),
    [detail, setDetail] = useState(null),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(() => {
      try {
        return JSON.parse(localStorage.getItem("vendora-saved") || "[]");
      } catch {
        return [];
      }
    }),
    [onlySaved, setOnlySaved] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem("vendora-saved", JSON.stringify(saved));
    } catch {}
  }, [saved]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 2500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const close = (e) => e.key === "Escape" && setDetail(null);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);

  const api = async (path, method = "GET", body) => {
    let r = await fetch("/api" + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    let text = await r.text(),
      data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      throw Error("The API is not responding. Is the server running?");
    }
    if (!r.ok) throw Error(data?.error || "Request failed (" + r.status + ")");
    return data;
  };
  const run = async (fn) => {
    try {
      setMessage(null);
      setBusy(true);
      await fn();
    } catch (e) {
      setMessage({ tone: "error", text: e.message });
    } finally {
      setBusy(false);
    }
  };
  const productUrl = (n, q = query, c = category) =>
    "/products?limit=" +
    PAGE_SIZE +
    "&page=" +
    n +
    "&q=" +
    encodeURIComponent(q) +
    "&category=" +
    encodeURIComponent(c);
  const load = (q = query, c = category) =>
    run(async () => {
      let rows = await api(productUrl(1, q, c));
      setProducts(rows);
      setProductPage(1);
      setMore(rows.length === PAGE_SIZE && !q);
    });
  const loadMore = () =>
    run(async () => {
      let rows = await api(productUrl(productPage + 1));
      setProducts([...products, ...rows]);
      setProductPage(productPage + 1);
      setMore(rows.length === PAGE_SIZE);
    });
  useEffect(() => {
    run(async () => {
      setUser(await api("/me"));
      setCategories(await api("/categories"));
      setCart(await api("/cart"));
      let rows = await api(productUrl(1, "", ""));
      setProducts(rows);
      setMore(rows.length === PAGE_SIZE);
    });
  }, []);
  const navigate = async (p) => {
    setPage(p);
    window.scrollTo({ top: 0 });
    await run(async () => {
      if (p === "Orders") setOrders(await api("/orders"));
      if (p === "Dashboard")
        setMerchant(await api("/merchant" + (shop ? "?store=" + shop : "")));
      if (p === "Admin") setStores(await api("/admin/stores"));
    });
  };
  const setQuantity = (id, n) =>
    run(async () => {
      setCart(await api("/cart", "PUT", { productId: id, quantity: n }));
      sessionStorage.removeItem("checkoutKey");
      setToast(n ? "Bag updated" : "Removed from bag");
    });
  const addToBag = (p) =>
    setQuantity(
      p.id,
      (cart.find((c) => c.productId === p.id)?.quantity || 0) + 1,
    );
  const open = (p) => {
    setDetail(p);
    fetch("/api/products/" + p.id).catch(() => {});
  };
  const formData = (e) => Object.fromEntries(new FormData(e.target));
  const bagCount = cart.reduce((s, i) => s + i.quantity, 0);
  const toggleSaved = (id) =>
    setSaved(
      saved.includes(id) ? saved.filter((x) => x !== id) : [...saved, id],
    );

  const shown = products
    .filter((p) => !onlySaved || saved.includes(p.id))
    .sort((a, b) =>
      sort === "low"
        ? Number(a.price) - Number(b.price)
        : sort === "high"
          ? Number(b.price) - Number(a.price)
          : sort === "name"
            ? a.name.localeCompare(b.name)
            : 0,
    );

  const orderCard = (o, owner = false) => (
    <article className="card order" key={o.id}>
      <header>
        <div>
          <b>{o.orderNumber || "Order #" + o.id}</b>
          <small>
            {o.store?.name} · {date(o.createdAt)}
          </small>
        </div>
        <Badge status={o.status} />
      </header>
      <ul>
        {o.items.map((i) => (
          <li key={i.id}>
            <span>
              {i.product.name} <em>× {i.quantity}</em>
            </span>
            <span>{money(Number(i.price) * i.quantity, o.currency)}</span>
          </li>
        ))}
      </ul>
      <footer>
        <b>Total {money(o.total, o.currency)}</b>
        <div className="row">
          {!owner && o.status === "PENDING" && (
            <button
              className="ghost"
              onClick={() =>
                run(async () => {
                  await api("/orders/" + o.id + "/cancel", "POST");
                  await navigate("Orders");
                  setToast("Order cancelled");
                })
              }
            >
              Cancel order
            </button>
          )}
          {owner &&
            ["PENDING", "PAID", "FULFILLED", "SHIPPED"].includes(o.status) && (
              <button
                className="primary small"
                onClick={() =>
                  run(async () => {
                    await api(
                      "/merchant/orders/" + o.id + "?store=" + o.storeId,
                      "POST",
                      {
                        status:
                          o.status === "SHIPPED" ? "DELIVERED" : "SHIPPED",
                      },
                    );
                    await navigate("Dashboard");
                  })
                }
              >
                Mark {o.status === "SHIPPED" ? "delivered" : "shipped"}
              </button>
            )}
        </div>
      </footer>
    </article>
  );

  const navItems = [
    "Shop",
    ...(user ? ["Orders"] : []),
    ...(user?.role === "MERCHANT" ? ["Dashboard"] : []),
    ...(user?.role === "ADMIN" ? ["Admin"] : []),
  ];

  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <button className="brand" onClick={() => navigate("Shop")}>
            vendora<span>.</span>
          </button>
          <nav>
            {navItems.map((p) => (
              <button
                key={p}
                className={page === p ? "active" : ""}
                onClick={() => navigate(p)}
              >
                {p}
              </button>
            ))}
          </nav>
          <div className="topbar-actions">
            <button className="bag" onClick={() => navigate("Cart")}>
              Bag
              {bagCount > 0 && <span className="count">{bagCount}</span>}
            </button>
            {user ? (
              <div className="user">
                <span className="avatar">{user.name.charAt(0)}</span>
                <div>
                  <b>{user.name}</b>
                  <small>{user.role.toLowerCase()}</small>
                </div>
                <button
                  className="link"
                  onClick={() =>
                    run(async () => {
                      await api("/logout", "POST");
                      setUser(null);
                      setCart([]);
                      setPage("Shop");
                    })
                  }
                >
                  Sign out
                </button>
              </div>
            ) : (
              <button
                className="primary small"
                onClick={() => setPage("Sign in")}
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="wrap">
        {toast && (
          <div className="toast" role="status">
            ✓ {toast}
          </div>
        )}
        {message && (
          <div role="alert" className={"notice " + message.tone}>
            <span>{message.text}</span>
            <button
              className="link"
              onClick={() => setMessage(null)}
              aria-label="Dismiss"
            >
              ×
            </button>
          </div>
        )}

        {page === "Shop" && (
          <>
            <section className="hero">
              <div>
                <small className="eyebrow">
                  Independent stores · one marketplace
                </small>
                <h1>Find something made with care.</h1>
                <p>
                  Browse thousands of products from independent stores, and
                  check out from several shops in one go.
                </p>
              </div>
              <div className="hero-stats">
                <div>
                  <b>200</b>
                  <span>stores</span>
                </div>
                <div>
                  <b>{categories.length || 12}</b>
                  <span>categories</span>
                </div>
                <div>
                  <b>Cash</b>
                  <span>on delivery</span>
                </div>
              </div>
            </section>

            <div className="chips" role="tablist" aria-label="Categories">
              {[{ id: "", name: "All" }, ...categories].map((c) => (
                <button
                  key={c.id || "all"}
                  role="tab"
                  aria-selected={category === c.id}
                  className={category === c.id ? "chip active" : "chip"}
                  onClick={() => {
                    setCategory(c.id);
                    setOnlySaved(false);
                    load(query, c.id);
                  }}
                >
                  {c.id && <span>{look(c.id)[0]}</span>}
                  {c.name}
                </button>
              ))}
            </div>

            <form
              className="toolbar"
              onSubmit={(e) => {
                e.preventDefault();
                load();
              }}
            >
              <div className="search">
                <span aria-hidden="true">⌕</span>
                <input
                  aria-label="Search products"
                  placeholder="Search products, e.g. olive oil, sneakers…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <button className="primary small">Search</button>
              </div>
              <select
                aria-label="Sort products"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
              >
                <option value="featured">Newest first</option>
                <option value="low">Price: low to high</option>
                <option value="high">Price: high to low</option>
                <option value="name">Name: A to Z</option>
              </select>
              <button
                type="button"
                aria-pressed={onlySaved}
                className={onlySaved ? "toggle on" : "toggle"}
                onClick={() => setOnlySaved(!onlySaved)}
              >
                ♥ Saved {saved.length > 0 && `(${saved.length})`}
              </button>
            </form>

            <p className="result-count">
              {shown.length} products{category && " in " + category}
              {query && ` matching “${query}”`}
            </p>

            <div className="grid">
              {shown.map((p) => (
                <article className="product card" key={p.id}>
                  <button
                    className="product-media"
                    aria-label={"View " + p.name}
                    onClick={() => open(p)}
                  >
                    <Tile category={p.category.name} />
                  </button>
                  <button
                    className={"heart" + (saved.includes(p.id) ? " on" : "")}
                    aria-label={"Save " + p.name}
                    aria-pressed={saved.includes(p.id)}
                    onClick={() => toggleSaved(p.id)}
                  >
                    {saved.includes(p.id) ? "♥" : "♡"}
                  </button>
                  <div className="product-body">
                    <small>{p.store?.name}</small>
                    <h3>
                      <button onClick={() => open(p)}>{p.name}</button>
                    </h3>
                    <div className="product-foot">
                      <div>
                        <b>{money(p.price, p.currency)}</b>
                        <span className={p.stock ? "stock" : "stock out"}>
                          {p.stock ? p.stock + " in stock" : "Sold out"}
                        </span>
                      </div>
                      <button
                        className="add"
                        disabled={!p.stock || busy}
                        aria-label={"Add " + p.name + " to bag"}
                        onClick={() => addToBag(p)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
            {!shown.length && (
              <div className="empty card">
                {onlySaved
                  ? "Tap the heart on any product to save it here."
                  : "No products found. Try another search or category."}
              </div>
            )}
            {more && !onlySaved && (
              <div className="center">
                <button className="ghost" disabled={busy} onClick={loadMore}>
                  {busy ? "Loading…" : "Show more products"}
                </button>
              </div>
            )}
          </>
        )}

        {["Sign in", "Register"].includes(page) && (
          <section className="auth card">
            <small className="eyebrow">Welcome to Vendora</small>
            <h1>{page === "Register" ? "Create your account" : "Sign in"}</h1>
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                let data = formData(e);
                run(async () => {
                  if (page === "Register") {
                    await api("/register", "POST", data);
                    setPage("Sign in");
                    setMessage({
                      tone: "success",
                      text: "Account created. Sign in to continue.",
                    });
                  } else {
                    setUser(await api("/login", "POST", data));
                    setCart(await api("/cart"));
                    setPage("Shop");
                    setToast("Signed in");
                  }
                });
              }}
            >
              {page === "Register" && (
                <label>
                  Full name
                  <input name="name" required />
                </label>
              )}
              <label>
                Email
                <input type="email" name="email" id="email" required />
              </label>
              <label>
                Password
                <input
                  type="password"
                  name="password"
                  minLength={10}
                  required
                />
              </label>
              {page === "Register" && (
                <label>
                  Store name{" "}
                  <span className="hint">only if you are a merchant</span>
                  <input name="storeName" />
                </label>
              )}
              <button className="primary" disabled={busy}>
                {page === "Register" ? "Create account" : "Sign in"}
              </button>
            </form>
            <button
              className="link"
              onClick={() =>
                setPage(page === "Register" ? "Sign in" : "Register")
              }
            >
              {page === "Register"
                ? "Already have an account? Sign in"
                : "New here? Create an account"}
            </button>
            {page === "Sign in" && (
              <div className="demo">
                <small>Demo accounts · password VendoraDemo2026!</small>
                <div className="row">
                  {DEMO_ACCOUNTS.map(([role, email]) => (
                    <button
                      key={email}
                      className="chip"
                      onClick={() =>
                        (document.getElementById("email").value = email)
                      }
                    >
                      {role}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {page === "Cart" && (
          <>
            <h1 className="page-title">Your bag</h1>
            {!cart.length ? (
              <div className="empty card">
                Your bag is empty.{" "}
                <button className="link" onClick={() => navigate("Shop")}>
                  Continue shopping
                </button>
              </div>
            ) : (
              <div className="split">
                <section className="card">
                  {cart.map((i) => (
                    <div className="bag-row" key={i.productId}>
                      <Tile category={i.category} size="small" />
                      <div>
                        <b>{i.name}</b>
                        <small>{i.storeName}</small>
                        <span>{money(i.price, i.currency)}</span>
                      </div>
                      <div className="stepper">
                        <button
                          aria-label="Less"
                          onClick={() =>
                            setQuantity(i.productId, i.quantity - 1)
                          }
                        >
                          −
                        </button>
                        <span>{i.quantity}</span>
                        <button
                          aria-label="More"
                          onClick={() =>
                            setQuantity(i.productId, i.quantity + 1)
                          }
                        >
                          +
                        </button>
                      </div>
                      <button
                        className="link"
                        onClick={() => setQuantity(i.productId, 0)}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  <p className="note">
                    Products from {new Set(cart.map((i) => i.storeId)).size}{" "}
                    store(s): each store gets its own order.
                  </p>
                </section>
                <aside className="card summary">
                  <h2>Summary</h2>
                  <div className="line">
                    <span>Items</span>
                    <span>{bagCount}</span>
                  </div>
                  <div className="line total">
                    <span>Total</span>
                    <span>
                      {totalsByCurrency(
                        cart.map((i) => ({
                          currency: i.currency,
                          amount: Number(i.price) * i.quantity,
                        })),
                      )}
                    </span>
                  </div>
                  <form
                    className="form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      let data = formData(e);
                      run(async () => {
                        let key =
                          sessionStorage.getItem("checkoutKey") ||
                          crypto.randomUUID();
                        sessionStorage.setItem("checkoutKey", key);
                        await api("/checkout", "POST", {
                          ...data,
                          requestKey: key,
                        });
                        sessionStorage.removeItem("checkoutKey");
                        setCart(await api("/cart"));
                        await navigate("Orders");
                        setMessage({
                          tone: "success",
                          text: "Order placed. Payment: cash on delivery.",
                        });
                      });
                    }}
                  >
                    <label>
                      Shipping address
                      <textarea
                        name="address"
                        required
                        minLength={8}
                        rows={2}
                      />
                    </label>
                    <div className="two">
                      <label>
                        City
                        <input name="city" maxLength={80} />
                      </label>
                      <label>
                        Country
                        <input
                          name="country"
                          defaultValue="PS"
                          required
                          pattern="[A-Za-z]{2}"
                          maxLength={2}
                        />
                      </label>
                    </div>
                    <small className="hint">Payment: cash on delivery</small>
                    {user ? (
                      <button className="primary" disabled={busy}>
                        {busy ? "Placing order…" : "Place order"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="primary"
                        onClick={() => setPage("Sign in")}
                      >
                        Sign in to check out
                      </button>
                    )}
                  </form>
                </aside>
              </div>
            )}
          </>
        )}

        {page === "Orders" && (
          <>
            <h1 className="page-title">Your orders</h1>
            <div className="stack">{orders.map((o) => orderCard(o))}</div>
            {!orders.length && <div className="empty card">No orders yet.</div>}
          </>
        )}

        {page === "Dashboard" && merchant && (
          <>
            <div className="page-head">
              <div>
                <small className="eyebrow">Merchant workspace</small>
                <h1 className="page-title">{merchant.store.name}</h1>
              </div>
              {merchant.stores.length > 1 && (
                <select
                  aria-label="Store"
                  value={merchant.store.id}
                  onChange={(e) => {
                    let store = e.target.value;
                    setShop(store);
                    run(async () =>
                      setMerchant(await api("/merchant?store=" + store)),
                    );
                  }}
                >
                  {merchant.stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="stats">
              <div className="card stat">
                <small>Products (latest)</small>
                <b>{merchant.products.length}</b>
              </div>
              <div className="card stat">
                <small>Recent orders</small>
                <b>{merchant.orders.length}</b>
              </div>
              <div className="card stat">
                <small>Waiting to ship</small>
                <b>
                  {
                    merchant.orders.filter((o) =>
                      ["PENDING", "PAID", "FULFILLED"].includes(o.status),
                    ).length
                  }
                </b>
              </div>
              <div className="card stat">
                <small>Recent sales</small>
                <b>
                  {money(
                    merchant.orders
                      .filter(
                        (o) => !["CANCELLED", "REFUNDED"].includes(o.status),
                      )
                      .reduce((s, o) => s + Number(o.total), 0),
                    merchant.store.currency,
                  )}
                </b>
              </div>
            </div>

            <section className="card">
              <h2>Add a product</h2>
              <form
                className="inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  let f = e.target,
                    d = formData(e);
                  run(async () => {
                    await api(
                      "/merchant/products?store=" + merchant.store.id,
                      "POST",
                      {
                        ...d,
                        stock: Number(d.stock),
                      },
                    );
                    f.reset();
                    await navigate("Dashboard");
                    setToast("Product added");
                  });
                }}
              >
                <input name="name" placeholder="Product name" required />
                <select name="category" aria-label="Category">
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <input
                  name="price"
                  type="number"
                  min="0.01"
                  step="0.01"
                  placeholder={"Price (" + merchant.store.currency + ")"}
                  required
                />
                <input
                  name="stock"
                  type="number"
                  min="0"
                  placeholder="Stock"
                  required
                />
                <input name="sku" placeholder="SKU (optional)" maxLength={40} />
                <button className="primary">Add</button>
              </form>
            </section>

            <section className="card">
              <h2>Inventory</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>SKU</th>
                      <th>Price ({merchant.store.currency})</th>
                      <th>Stock</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {merchant.products.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <div className="cell-product">
                            <Tile category={p.category.name} size="tiny" />
                            <div>
                              <b>{p.name}</b>
                              <small>{p.category.name}</small>
                            </div>
                          </div>
                        </td>
                        <td className="muted">{p.sku}</td>
                        <td>
                          <input
                            form={"p" + p.id}
                            name="price"
                            defaultValue={p.price}
                            type="number"
                            min="0.01"
                            step="0.01"
                          />
                        </td>
                        <td>
                          <input
                            form={"p" + p.id}
                            name="stock"
                            defaultValue={p.stock}
                            type="number"
                            min="0"
                          />
                        </td>
                        <td>
                          <span
                            className={"badge " + (p.active ? "green" : "grey")}
                          >
                            {p.active ? "Active" : "Hidden"}
                          </span>
                        </td>
                        <td>
                          <form
                            id={"p" + p.id}
                            className="row end"
                            onSubmit={(e) => {
                              e.preventDefault();
                              let d = formData(e);
                              run(async () => {
                                await api(
                                  "/merchant/products?store=" +
                                    merchant.store.id,
                                  "POST",
                                  { ...p, ...d, stock: Number(d.stock) },
                                );
                                await navigate("Dashboard");
                                setToast("Saved");
                              });
                            }}
                          >
                            <button className="ghost small">Save</button>
                            <button
                              type="button"
                              className="link"
                              onClick={() =>
                                run(async () => {
                                  await api(
                                    "/merchant/products?store=" +
                                      merchant.store.id,
                                    "POST",
                                    { ...p, active: !p.active },
                                  );
                                  await navigate("Dashboard");
                                })
                              }
                            >
                              {p.active ? "Hide" : "Show"}
                            </button>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <h2 className="section-title">Store orders</h2>
            <div className="stack">
              {merchant.orders.map((o) => orderCard(o, true))}
            </div>
          </>
        )}

        {page === "Admin" && (
          <>
            <div className="page-head">
              <div>
                <small className="eyebrow">Platform admin</small>
                <h1 className="page-title">Stores</h1>
              </div>
            </div>
            <div className="stats">
              {["APPROVED", "PENDING", "SUSPENDED", "REJECTED"].map((s) => (
                <div className="card stat" key={s}>
                  <small>{s.charAt(0) + s.slice(1).toLowerCase()}</small>
                  <b>{stores.filter((x) => x.status === s).length}</b>
                </div>
              ))}
            </div>
            <section className="card">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Store</th>
                      <th>Owner</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...stores]
                      .sort(
                        (a, b) =>
                          (b.status === "PENDING") - (a.status === "PENDING") ||
                          a.id - b.id,
                      )
                      .map((s) => (
                        <tr key={s.id}>
                          <td className="muted">{s.id}</td>
                          <td>
                            <b>{s.name}</b>
                          </td>
                          <td>
                            {s.owner.name}
                            <small className="block muted">
                              {s.owner.email}
                            </small>
                          </td>
                          <td>
                            <Badge status={s.status} />
                          </td>
                          <td>
                            <div className="row end">
                              {["APPROVED", "SUSPENDED", "REJECTED"]
                                .filter((status) => status !== s.status)
                                .map((status) => (
                                  <button
                                    key={status}
                                    className={
                                      status === "APPROVED"
                                        ? "ghost small"
                                        : "link"
                                    }
                                    onClick={() =>
                                      run(async () => {
                                        await api(
                                          "/admin/stores/" + s.id,
                                          "POST",
                                          { status },
                                        );
                                        await navigate("Admin");
                                      })
                                    }
                                  >
                                    {status === "APPROVED"
                                      ? "Approve"
                                      : status === "SUSPENDED"
                                        ? "Suspend"
                                        : "Reject"}
                                  </button>
                                ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </section>
            <section className="card">
              <h2>Add a category</h2>
              <form
                className="inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  let f = e.target,
                    d = formData(e);
                  run(async () => {
                    await api("/admin/categories", "POST", d);
                    setCategories(await api("/categories"));
                    f.reset();
                    setToast("Category added");
                  });
                }}
              >
                <input name="name" placeholder="Category name" required />
                <button className="primary">Add</button>
              </form>
              <p className="note">
                Monitoring: open http://localhost:5601 (Kibana) and create a
                data view for vendora-events* on @timestamp.
              </p>
            </section>
          </>
        )}

        {detail && (
          <div className="modal-backdrop" onClick={() => setDetail(null)}>
            <section
              className="modal"
              role="dialog"
              aria-modal="true"
              aria-label={detail.name}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                className="close"
                autoFocus
                onClick={() => setDetail(null)}
                aria-label="Close product details"
              >
                ×
              </button>
              <Tile category={detail.category.name} size="large" />
              <div className="modal-body">
                <small className="eyebrow">
                  {detail.category.name} · {detail.store?.name}
                </small>
                <h2>{detail.name}</h2>
                <p className="price">{money(detail.price, detail.currency)}</p>
                <dl>
                  <dt>SKU</dt>
                  <dd>{detail.sku}</dd>
                  <dt>Availability</dt>
                  <dd>
                    {detail.stock ? detail.stock + " in stock" : "Sold out"}
                  </dd>
                  <dt>Sold by</dt>
                  <dd>{detail.store?.name}</dd>
                </dl>
                <div className="row">
                  <button
                    className="primary"
                    disabled={!detail.stock || busy}
                    onClick={() => addToBag(detail)}
                  >
                    Add to bag
                  </button>
                  <button
                    className="ghost"
                    onClick={() => toggleSaved(detail.id)}
                  >
                    {saved.includes(detail.id) ? "♥ Saved" : "♡ Save"}
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}
      </main>

      <footer className="site-footer">
        <div className="wrap">
          <b>
            vendora<span>.</span>
          </b>
          <span>Independent stores, one marketplace.</span>
          <small>Group 3 · Advanced Database Systems</small>
        </div>
      </footer>
    </>
  );
}

createRoot(document.getElementById("root")).render(<App />);
