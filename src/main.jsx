import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "./app.css";
import {
  Badge,
  Tile,
  date,
  formData,
  look,
  money,
  totalsByCurrency,
} from "./ui.jsx";
import {
  Categories,
  Operations,
  Profile,
  Sales,
  StoreProfile,
  Users,
} from "./panels.jsx";

// Opt-in browser demo. Measure completed responses and the next render
// opportunity without recording addresses, request bodies or credentials.
const timing = new URLSearchParams(location.search).get("timing") === "1";
let actionStart = 0;
if (timing) {
  const start = () => { actionStart = performance.now(); };
  document.addEventListener("click", start, true);
  document.addEventListener("submit", start, true);
}
function recordTiming(path, start, action, status) {
  const elapsed = Math.round(performance.now() - start);
  const url = new URL(path, location.origin);
  const store = url.searchParams.get("store");
  const label = url.pathname + (store ? " · store " + store : "") +
    (url.searchParams.get("q") ? " · search" : "");
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const output = document.getElementById("demo-times");
    if (!output) return;
    const line = document.createElement("div");
    line.textContent = label + " · " + status + " · " + elapsed + " ms" +
      (action ? " · +" + Math.round(performance.now() - action) + " ms" : "");
    output.prepend(line);
    if (output.children.length > 8) output.lastChild.remove();
  }));
}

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
    [price, setPrice] = useState({ min: "", max: "" }),
    [storeFilter, setStoreFilter] = useState(null),
    [adminTab, setAdminTab] = useState("Stores"),
    [addresses, setAddresses] = useState([]),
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
    const started = performance.now(), action = actionStart;
    let r = await fetch("/api" + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    let text = await r.text(),
      data = null;
    if (timing) recordTiming(path, started, action, r.status);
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
  const fetchMerchant = async (store, pages = 1) => {
    let all;
    for (let n = 1; n <= pages; n++) {
      let next = await api(
        "/merchant?" + new URLSearchParams({ store: store || "", page: n }),
      );
      all = all
        ? {
            ...all,
            products: [...all.products, ...next.products],
            orders: [...all.orders, ...next.orders],
          }
        : next;
    }
    return { ...all, pages };
  };
  // "expected" is what this page showed, so the server can tell what the merchant changed
  // from what was sold or edited in the meantime
  const saveProduct = async (p, changes) => {
    try {
      await api("/merchant/products?store=" + merchant.store.id, "POST", {
        ...p,
        ...changes,
        expected: {
          name: p.name,
          price: p.price,
          stock: p.stock,
          category: p.category.name,
          active: p.active,
        },
      });
    } finally {
      setMerchant(await fetchMerchant(merchant.store.id, merchant.pages));
    }
  };
  // Sorting and filters run in the database, over all products and not only the loaded ones.
  const productUrl = (n, f) =>
    "/products?" +
    new URLSearchParams({
      limit: PAGE_SIZE,
      page: n,
      q: f.query,
      category: f.category,
      sort: f.sort,
      min: f.price.min,
      max: f.price.max,
      store: f.store?.id || "",
      ...(f.onlySaved && { ids: saved.join(",") }),
    });
  const filters = {
    query,
    category,
    sort,
    price,
    store: storeFilter,
    onlySaved,
  };
  const load = (changes = {}) =>
    run(async () => {
      let rows = await api(productUrl(1, { ...filters, ...changes }));
      setProducts(rows);
      setProductPage(1);
      setMore(rows.length === PAGE_SIZE);
    });
  const loadMore = () =>
    run(async () => {
      let rows = await api(productUrl(productPage + 1, filters));
      setProducts([...products, ...rows]);
      setProductPage(productPage + 1);
      setMore(rows.length === PAGE_SIZE);
    });
  useEffect(() => {
    run(async () => {
      setUser(await api("/me"));
      setCategories(await api("/categories"));
      setCart(await api("/cart"));
      let rows = await api(productUrl(1, filters));
      setProducts(rows);
      setMore(rows.length === PAGE_SIZE);
    });
  }, []);
  const navigate = async (p) => {
    setPage(p);
    window.scrollTo({ top: 0 });
    await run(async () => {
      if (p === "Orders") setOrders(await api("/orders"));
      if (p === "Cart" && user) setAddresses((await api("/profile")).addresses);
      if (p === "Dashboard") setMerchant(await fetchMerchant(shop));
      if (p === "Admin") {
        // every page: a store that waits for approval has the highest id
        let all = [],
          rows;
        do {
          rows = await api(
            "/admin/stores?limit=100&page=" + (all.length / 100 + 1),
          );
          all.push(...rows);
        } while (rows.length === 100);
        setStores(all);
      }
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
  const bagCount = cart.reduce((s, i) => s + i.quantity, 0);
  const toggleSaved = (id) =>
    setSaved(
      saved.includes(id) ? saved.filter((x) => x !== id) : [...saved, id],
    );

  const shown = onlySaved
    ? products.filter((p) => saved.includes(p.id))
    : products;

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
      {o.shippingAddress && (
        <p className="note">
          Deliver to: {o.shippingAddress}
          {o.shippingCity && ", " + o.shippingCity}
        </p>
      )}
      <footer>
        <b>Total {money(o.total, o.currency)}</b>
        <div className="row">
          {!owner && o.status === "PENDING" && (
            <button
              className="ghost"
              onClick={() =>
                window.confirm("Cancel this order?") &&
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
    ...(user ? ["Orders", "Profile"] : []),
    ...(user?.role === "MERCHANT" ? ["Dashboard"] : []),
    ...(user?.role === "ADMIN" ? ["Admin"] : []),
  ];

  return (
    <>
      {timing && <aside style={{padding:"8px 4%",background:"#eee9ff",fontSize:13}}>
        <b>Browser timings · HTTP status · request · +time from action to next frames</b>
        <div id="demo-times" style={{maxHeight:105,overflow:"auto"}} />
      </aside>}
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
                    load({ category: c.id, onlySaved: false });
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
              <div className="price-range">
                {["min", "max"].map((k) => (
                  <input
                    key={k}
                    type="number"
                    min="0"
                    step="any"
                    aria-label={k === "min" ? "Lowest price" : "Highest price"}
                    placeholder={k === "min" ? "Min" : "Max"}
                    value={price[k]}
                    onChange={(e) =>
                      setPrice({ ...price, [k]: e.target.value })
                    }
                    onBlur={() => load()}
                  />
                ))}
              </div>
              <select
                aria-label="Sort products"
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value);
                  load({ sort: e.target.value });
                }}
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
                onClick={() => {
                  setOnlySaved(!onlySaved);
                  load({ onlySaved: !onlySaved });
                }}
              >
                ♥ Saved {saved.length > 0 && `(${saved.length})`}
              </button>
            </form>

            {storeFilter && (
              <div className="card store-banner">
                {storeFilter.logo && (
                  <Tile
                    category=""
                    size="tiny"
                    image={storeFilter.logo}
                    alt=""
                  />
                )}
                <div>
                  <b>{storeFilter.name}</b>
                  <small className="block muted">
                    {storeFilter.description}
                  </small>
                </div>
                <button
                  className="link"
                  onClick={() => {
                    setStoreFilter(null);
                    load({ store: null });
                  }}
                >
                  Show all stores
                </button>
              </div>
            )}

            <p className="result-count">
              {shown.length}
              {more && "+"} products{category && " in " + category}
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
                    <Tile
                      category={p.category.name}
                      image={p.image}
                      alt={p.name}
                    />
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
                    <small>
                      <button
                        className="store-link"
                        onClick={() => {
                          setStoreFilter(p.store);
                          load({ store: p.store });
                          window.scrollTo({ top: 0 });
                        }}
                      >
                        {p.store?.name}
                      </button>
                    </small>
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
            {more && (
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
                    {addresses.length > 0 && (
                      <label>
                        Saved address
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            let a = addresses[e.target.value],
                              f = e.target.form;
                            if (!a) return;
                            f.address.value = a.address;
                            f.city.value = a.city;
                            f.country.value = a.country;
                          }}
                        >
                          <option value="">Choose…</option>
                          {addresses.map((a, n) => (
                            <option key={a.id} value={n}>
                              {a.address}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label>
                      Shipping address
                      <textarea
                        name="address"
                        required
                        minLength={8}
                        maxLength={300}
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

        {page === "Profile" && user && (
          <Profile
            api={api}
            run={run}
            toast={setToast}
            onName={(name) => setUser({ ...user, name })}
          />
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
                    run(async () => setMerchant(await fetchMerchant(store)));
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

            <Sales api={api} run={run} store={merchant.store} />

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
                <input
                  name="image"
                  type="url"
                  pattern="https://.*"
                  placeholder="Picture address, https:// (optional)"
                />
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
                            <Tile
                              category={p.category.name}
                              size="tiny"
                              image={p.image}
                            />
                            <div className="cell-fields">
                              <input
                                key={p.name}
                                form={"p" + p.id}
                                name="name"
                                aria-label="Name"
                                defaultValue={p.name}
                                required
                                maxLength={200}
                              />
                              <input
                                key={"i" + p.image}
                                form={"p" + p.id}
                                name="image"
                                type="url"
                                pattern="https://.*"
                                aria-label="Picture address"
                                placeholder="Picture address, https://"
                                defaultValue={p.image}
                              />
                              <small>{p.category.name}</small>
                            </div>
                          </div>
                        </td>
                        <td className="muted">{p.sku}</td>
                        <td>
                          <input
                            key={p.price}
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
                            key={p.stock}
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
                                await saveProduct(p, {
                                  ...d,
                                  stock: Number(d.stock),
                                });
                                setToast("Saved");
                              });
                            }}
                          >
                            <button className="ghost small">Save</button>
                            <button
                              type="button"
                              className="link"
                              onClick={() =>
                                run(() => saveProduct(p, { active: !p.active }))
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

            <StoreProfile
              api={api}
              run={run}
              toast={setToast}
              store={merchant.store}
            />

            <h2 className="section-title">Store orders</h2>
            <div className="stack">
              {merchant.orders.map((o) => orderCard(o, true))}
            </div>
            {(merchant.orders.length === 50 * merchant.pages ||
              merchant.products.length === 100 * merchant.pages) && (
              <div className="center">
                <button
                  className="ghost"
                  onClick={() =>
                    run(async () =>
                      setMerchant(
                        await fetchMerchant(
                          merchant.store.id,
                          merchant.pages + 1,
                        ),
                      ),
                    )
                  }
                >
                  Load older products and orders
                </button>
              </div>
            )}
          </>
        )}

        {page === "Admin" && (
          <>
            <div className="page-head">
              <div>
                <small className="eyebrow">Platform admin</small>
                <h1 className="page-title">{adminTab}</h1>
              </div>
            </div>
            <div className="chips" role="tablist" aria-label="Admin">
              {["Stores", "Users", "Categories", "Operations", "Performance Lab"].map((t) => (
                <button
                  key={t}
                  role="tab"
                  aria-selected={adminTab === t}
                  className={adminTab === t ? "chip active" : "chip"}
                  onClick={() => setAdminTab(t)}
                >
                  {t}
                </button>
              ))}
            </div>
            {adminTab === "Stores" && (
              <>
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
                              (b.status === "PENDING") -
                                (a.status === "PENDING") || a.id - b.id,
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
              </>
            )}
            {adminTab === "Users" && (
              <Users api={api} run={run} toast={setToast} me={user} />
            )}
            {adminTab === "Categories" && (
              <Categories
                api={api}
                run={run}
                toast={setToast}
                categories={categories}
                reload={async () => setCategories(await api("/categories"))}
              />
            )}
            {adminTab === "Performance Lab" && (
              <iframe title="Performance Lab" src="/api/admin/lab/index.html" style={{width:"100%",height:"82vh",border:0,borderRadius:16}} />
            )}
            {adminTab === "Operations" && <Operations api={api} run={run} />}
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
              <Tile
                category={detail.category.name}
                size="large"
                image={detail.image}
                alt={detail.name}
              />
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
