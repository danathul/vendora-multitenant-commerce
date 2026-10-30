import React, { useState as S, useEffect as E } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import "./pastel.css";
const photo = (p) =>
  "/images/" +
  (p.name.toLowerCase().includes("mug")
    ? "mug"
    : p.name.toLowerCase().includes("tote")
      ? "tote"
      : p.name.toLowerCase().includes("lamp")
        ? "lamp"
        : p.name.toLowerCase().includes("cushion")
          ? "cushion"
          : p.name.toLowerCase().includes("notebook")
            ? "notebook"
            : "clock") +
  ".jpg";
function App() {
  const [detail, D] = S(null),
    [sort, SS] = S("featured"),
    [saved, SV] = S(() => {
      try {
        return JSON.parse(localStorage.getItem("vendora-saved") || "[]");
      } catch {
        return [];
      }
    }),
    [onlySaved, OS] = S(false),
    [toast, T] = S("");
  E(() => {
    localStorage.setItem("vendora-saved", JSON.stringify(saved));
  }, [saved]);
  E(() => {
    if (!toast) return;
    const timer = setTimeout(() => T(""), 2500);
    return () => clearTimeout(timer);
  }, [toast]);
  E(() => {
    const close = (e) => {
      if (e.key === "Escape") D(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);
  const [page, P] = S("Shop"),
    [user, U] = S(null),
    [products, PS] = S([]),
    [categories, CS] = S([]),
    [cart, C] = S([]),
    [message, M] = S(""),
    [query, Q] = S(""),
    [category, CT] = S(""),
    [orders, O] = S([]),
    [merchant, MT] = S(null),
    [stores, ST] = S([]);
  const api = async (path, method = "GET", body) => {
    let r = await fetch("/api" + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = await r.json();
    if (!r.ok) throw Error(data.error);
    return data;
  };
  const run = async (fn) => {
    try {
      M("");
      await fn();
    } catch (e) {
      M(e.message);
    }
  };
  const load = () =>
    run(async () =>
      PS(
        await api(
          "/products?q=" + encodeURIComponent(query) + "&category=" + category,
        ),
      ),
    );
  E(() => {
    run(async () => {
      U(await api("/me"));
      CS(await api("/categories"));
      C(await api("/cart"));
      PS(await api("/products"));
    });
  }, []);
  const navigate = async (p) => {
    P(p);
    await run(async () => {
      if (p === "Orders") O(await api("/orders"));
      if (p === "Dashboard") MT(await api("/merchant"));
      if (p === "Admin") ST(await api("/admin/stores"));
    });
  };
  const quantity = async (id, n) =>
    run(async () => {
      C(await api("/cart", "PUT", { productId: id, quantity: n }));
      sessionStorage.removeItem("checkoutKey");
      T(n ? "Your bag has been updated ✨" : "Item removed");
    });
  const total = cart.reduce((s, i) => s + Number(i.price) * i.quantity, 0);
  const formData = (e) => Object.fromEntries(new FormData(e.target));
  const orderCards = (rows, owner = false) =>
    rows.map((o) => (
      <article className="order" key={o.id}>
        <div>
          <b>Order #{o.id}</b>
          <span className="badge">{o.status}</span>
        </div>
        {o.items.map((i) => (
          <p key={i.id}>
            {i.product.name} × {i.quantity}
            <strong>${(Number(i.price) * i.quantity).toFixed(2)}</strong>
          </p>
        ))}
        {!owner && o.status === "PENDING" && (
          <button
            onClick={() =>
              run(async () => {
                await api("/orders/" + o.id + "/cancel", "POST");
                navigate("Orders");
              })
            }
          >
            Cancel order
          </button>
        )}
        {owner && ["PENDING", "SHIPPED"].includes(o.status) && (
          <button
            onClick={() =>
              run(async () => {
                await api("/merchant/orders/" + o.id, "POST", {
                  status: o.status === "PENDING" ? "SHIPPED" : "DELIVERED",
                });
                navigate("Dashboard");
              })
            }
          >
            Mark {o.status === "PENDING" ? "shipped" : "delivered"}
          </button>
        )}
      </article>
    ));
  return (
    <>
      <div className="announcement">
        A world of independent finds{" "}
        <span>Made for your everyday moments ✦</span>
      </div>
      <header>
        <a className="brand" onClick={() => navigate("Shop")}>
          vendora<span>●</span>
        </a>
        <nav>
          {[
            "Shop",
            "Orders",
            ...(user?.role === "MERCHANT" ? ["Dashboard"] : []),
            ...(user?.role === "ADMIN" ? ["Admin"] : []),
          ].map((p) => (
            <button
              className={page === p ? "selected" : ""}
              onClick={() => navigate(p)}
              key={p}
            >
              {p}
            </button>
          ))}
        </nav>
        <div className="actions">
          <button onClick={() => navigate("Cart")}>
            Bag ({cart.reduce((s, i) => s + i.quantity, 0)})
          </button>
          {user ? (
            <button
              onClick={() =>
                run(async () => {
                  await api("/logout", "POST");
                  U(null);
                  P("Shop");
                  C([]);
                })
              }
            >
              {user.name} · Sign out
            </button>
          ) : (
            <button onClick={() => P("Sign in")}>Sign in ↗</button>
          )}
        </div>
      </header>
      <main>
        {toast && (
          <div className="toast" role="status">
            ✓ {toast}
          </div>
        )}
        {message && (
          <div role="alert" className="notice">
            {message}
          </div>
        )}
        {page === "Shop" && (
          <>
            <section className="hero">
              <div>
                <small>THE EVERYDAY, A LITTLE MORE BEAUTIFUL</small>
                <h1>
                  Little things.
                  <br />
                  <em>Lovely living.</em>
                </h1>
                <p>
                  Discover thoughtful pieces from independent stores.
                  <br />
                  For your space, your rituals, and everything in between.
                </p>
                <a href="#catalog">
                  Find your favourites <span>↗</span>
                </a>
                <div className="hero-note">
                  <span>✧ Curated with care</span>
                  <span>♡ Independent by nature</span>
                </div>
              </div>
              <div className="hero-art">
                <img
                  src="/images/hero.jpg"
                  alt="A warm, thoughtfully styled living room"
                />
                <div className="floating-note">
                  <small>THE SLOW LIVING EDIT</small>
                  <b>A softer kind of everyday.</b>
                  <a href="#catalog">Explore the edit ↗</a>
                </div>
              </div>
            </section>
            <div className="benefits">
              <span>✧ Thoughtful everyday design</span>
              <span>◇ Discover independent stores</span>
              <span>♡ Find something that feels like you</span>
            </div>
            <div className="section-title" id="catalog">
              <div>
                <small>GOOD FINDS, GREAT FEELINGS</small>
                <h2>Your next little favourite</h2>
              </div>
              <span>
                {
                  products.filter((p) => !onlySaved || saved.includes(p.id))
                    .length
                }{" "}
                discoveries
              </span>
            </div>
            <form
              className="filters"
              onSubmit={(e) => {
                e.preventDefault();
                load();
              }}
            >
              <input
                aria-label="Search products"
                placeholder="Find something lovely…"
                value={query}
                onChange={(e) => Q(e.target.value)}
              />
              <select
                aria-label="Category"
                value={category}
                onChange={(e) => CT(e.target.value)}
              >
                <option value="">All categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button>Search ↗</button>
              <select
                aria-label="Sort products"
                value={sort}
                onChange={(e) => SS(e.target.value)}
              >
                <option value="featured">Featured finds</option>
                <option value="low">Price: low to high</option>
                <option value="high">Price: high to low</option>
                <option value="name">Name: A to Z</option>
              </select>
              <button
                type="button"
                aria-pressed={onlySaved}
                className={onlySaved ? "selected" : ""}
                onClick={() => OS(!onlySaved)}
              >
                ♡ Saved ({saved.length})
              </button>
            </form>
            <div className="grid">
              {products
                .filter((p) => !onlySaved || saved.includes(p.id))
                .sort((a, b) =>
                  sort === "low"
                    ? Number(a.price) - Number(b.price)
                    : sort === "high"
                      ? Number(b.price) - Number(a.price)
                      : sort === "name"
                        ? a.name.localeCompare(b.name)
                        : 0,
                )
                .map((p, i) => (
                  <article className="product" key={p.id}>
                    <div className={"art art" + (i % 4)}>
                      <button
                        className="image-button"
                        aria-label={"View " + p.name}
                        onClick={() => D(p)}
                      >
                        <img src={photo(p)} alt={p.name} loading="lazy" />
                      </button>
                      <label>{p.category.name}</label>
                      <button
                        className={
                          "heart " + (saved.includes(p.id) ? "hearted" : "")
                        }
                        aria-label={"Save " + p.name}
                        aria-pressed={saved.includes(p.id)}
                        onClick={() =>
                          SV(
                            saved.includes(p.id)
                              ? saved.filter((id) => id !== p.id)
                              : [...saved, p.id],
                          )
                        }
                      >
                        {saved.includes(p.id) ? "♥" : "♡"}
                      </button>
                      <button className="quickview" onClick={() => D(p)}>
                        Take a closer look ↗
                      </button>
                    </div>
                    <div className="product-info">
                      <small>{p.store.name}</small>
                      <h3>
                        <button onClick={() => D(p)}>{p.name}</button>
                      </h3>
                      <div className="product-bottom">
                        <div>
                          <b>${Number(p.price).toFixed(2)}</b>
                          <span className="stock-note">
                            {p.stock ? "In stock" : "Sold out"}
                          </span>
                        </div>
                        <button
                          disabled={!p.stock}
                          onClick={() =>
                            quantity(
                              p.id,
                              (cart.find((c) => c.productId === p.id)
                                ?.quantity || 0) + 1,
                            )
                          }
                        >
                          {p.stock ? "Add to bag +" : "Sold out"}
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
            </div>
            {!products.length && (
              <p className="empty">
                No products to display. Check the services or try another
                search.
              </p>
            )}
            {onlySaved && !products.some((p) => saved.includes(p.id)) && (
              <p className="empty">
                Your favourites live here. Tap a heart on any product to save
                it.
              </p>
            )}
            <section className="editorial">
              <div>
                <small>SMALL STORES. BIG PERSONALITY.</small>
                <h2>
                  Behind every find,
                  <br />
                  an independent story.
                </h2>
                <p>
                  Discover a collection of stores with their own point of view.
                  <br />
                  Your next favourite might be one scroll away.
                </p>
              </div>
              <button
                onClick={() => {
                  Q("");
                  CT("");
                  OS(false);
                  run(async () => PS(await api("/products")));
                  document
                    .getElementById("catalog")
                    .scrollIntoView({ behavior: "smooth" });
                }}
              >
                Explore all finds ↗
              </button>
            </section>
          </>
        )}
        {["Sign in", "Register"].includes(page) && (
          <section className="panel">
            <small>WELCOME TO VENDORA</small>
            <h1>
              {page === "Register"
                ? "Make yourself at home."
                : "Good to see you."}
            </h1>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                let data = formData(e);
                run(async () => {
                  if (page === "Register") {
                    await api("/register", "POST", data);
                    P("Sign in");
                    M("Account created. Sign in to continue.");
                  } else {
                    U(await api("/login", "POST", data));
                    C(await api("/cart"));
                    P("Shop");
                  }
                });
              }}
            >
              {page === "Register" && (
                <label>
                  Name
                  <input name="name" required />
                </label>
              )}
              <label>
                Email
                <input type="email" name="email" required />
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
                  Store name (only for merchants)
                  <input name="storeName" />
                </label>
              )}
              <button className="primary">{page}</button>
            </form>
            <button
              onClick={() => P(page === "Register" ? "Sign in" : "Register")}
            >
              {page === "Register"
                ? "Already have an account?"
                : "Create an account"}
            </button>
          </section>
        )}
        {page === "Cart" && (
          <section className="panel">
            <h1>Your bag.</h1>
            {cart.map((i) => (
              <div className="cartrow" key={i.productId}>
                <img className="cart-image" src={photo(i)} alt={i.name} />
                <div>
                  <b>{i.name}</b>
                  <p>${Number(i.price).toFixed(2)}</p>
                </div>
                <input
                  aria-label={"Quantity for " + i.name}
                  type="number"
                  min="0"
                  max="1000"
                  value={i.quantity}
                  onChange={(e) =>
                    quantity(i.productId, Number(e.target.value))
                  }
                />
                <button onClick={() => quantity(i.productId, 0)}>Remove</button>
              </div>
            ))}
            <h2>Total ${total.toFixed(2)}</h2>
            {cart.length > 0 && (
              <form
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
                    C(await api("/cart"));
                    navigate("Orders");
                    M("Order placed. Payment method: cash on delivery.");
                  });
                }}
              >
                <label>
                  Shipping address
                  <textarea name="address" required minLength={8} />
                </label>
                <p>Payment: cash on delivery</p>
                <button className="primary" disabled={!user}>
                  Place order
                </button>
                {!user && (
                  <button type="button" onClick={() => P("Sign in")}>
                    Sign in to checkout
                  </button>
                )}
              </form>
            )}
          </section>
        )}
        {page === "Orders" && (
          <>
            <h1>Your orders.</h1>
            {orderCards(orders)}
            {!orders.length && <p>No orders yet.</p>}
          </>
        )}
        {page === "Dashboard" && merchant && (
          <>
            <small>MERCHANT WORKSPACE</small>
            <h1>{merchant.store.name}</h1>
            <div className="stats">
              <article>
                <small>PRODUCTS</small>
                <h2>{merchant.products.length}</h2>
              </article>
              <article>
                <small>RECENT ORDERS</small>
                <h2>{merchant.orders.length}</h2>
              </article>
              <article>
                <small>RECENT SALES · EXCLUDING CANCELLATIONS</small>
                <h2>
                  $
                  {merchant.orders
                    .filter((o) => o.status !== "CANCELLED")
                    .reduce(
                      (s, o) =>
                        s +
                        o.items.reduce(
                          (t, i) => t + Number(i.price) * i.quantity,
                          0,
                        ),
                      0,
                    )
                    .toFixed(2)}
                </h2>
              </article>
            </div>
            <h2>Add a product</h2>
            <form
              className="productform"
              onSubmit={(e) => {
                e.preventDefault();
                let f = e.target,
                  d = formData(e);
                run(async () => {
                  await api("/merchant/products", "POST", {
                    ...d,
                    stock: Number(d.stock),
                    categoryId: Number(d.categoryId),
                  });
                  f.reset();
                  navigate("Dashboard");
                });
              }}
            >
              <input name="name" placeholder="Product name" required />
              <input
                name="price"
                type="number"
                min="0.01"
                step="0.01"
                placeholder="Price"
                required
              />
              <input
                name="stock"
                type="number"
                min="0"
                placeholder="Stock"
                required
              />
              <select name="categoryId">
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input name="description" placeholder="Description" />
              <button className="primary">Add product</button>
            </form>
            <h2>Inventory</h2>
            {merchant.products.map((p) => (
              <form
                className="inventory"
                key={p.id}
                onSubmit={(e) => {
                  e.preventDefault();
                  let d = formData(e);
                  run(async () => {
                    await api("/merchant/products", "POST", {
                      ...p,
                      ...d,
                      stock: Number(d.stock),
                    });
                    navigate("Dashboard");
                  });
                }}
              >
                <b>{p.name}</b>
                <label>
                  Price
                  <input
                    name="price"
                    defaultValue={p.price}
                    type="number"
                    min="0.01"
                    step="0.01"
                  />
                </label>
                <label>
                  Stock
                  <input
                    name="stock"
                    defaultValue={p.stock}
                    type="number"
                    min="0"
                  />
                </label>
                <button>Save</button>
                <button
                  type="button"
                  onClick={() =>
                    run(async () => {
                      await api("/merchant/products", "POST", {
                        ...p,
                        active: !p.active,
                      });
                      navigate("Dashboard");
                    })
                  }
                >
                  {p.active ? "Deactivate" : "Activate"}
                </button>
              </form>
            ))}
            <h2>Store orders</h2>
            {orderCards(merchant.orders, true)}
          </>
        )}
        {page === "Admin" && (
          <>
            <h1>Platform overview.</h1>
            {stores.map((s) => (
              <article className="order" key={s.id}>
                <h2>{s.name}</h2>
                <p>
                  {s.owner.email} · {s.status}
                </p>
                {["APPROVED", "SUSPENDED", "REJECTED"].map((status) => (
                  <button
                    key={status}
                    onClick={() =>
                      run(async () => {
                        await api("/admin/stores/" + s.id, "POST", { status });
                        navigate("Admin");
                      })
                    }
                  >
                    {status}
                  </button>
                ))}
              </article>
            ))}
            <h2>Add category</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                let d = formData(e);
                run(async () => {
                  await api("/admin/categories", "POST", d);
                  CS(await api("/categories"));
                  M("Category added");
                });
              }}
            >
              <input name="name" required />
              <button>Add</button>
            </form>
            <p>
              Monitoring: open http://localhost:5601 and create a data view for
              vendora-events* using @timestamp.
            </p>
          </>
        )}
        {detail && (
          <div className="modal-backdrop" onClick={() => D(null)}>
            <section
              className="product-modal"
              role="dialog"
              aria-modal="true"
              aria-label={detail.name}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                className="close-modal"
                autoFocus
                onClick={() => D(null)}
                aria-label="Close product details"
              >
                ×
              </button>
              <img src={photo(detail)} alt={detail.name} />
              <div>
                <small>
                  {detail.store.name} · {detail.category.name}
                </small>
                <h2>{detail.name}</h2>
                <p>{detail.description}</p>
                <h2>${Number(detail.price).toFixed(2)}</h2>
                <p>
                  {detail.stock} available · Sold by {detail.store.name}
                </p>
                <button
                  className="primary"
                  disabled={!detail.stock}
                  onClick={() =>
                    quantity(
                      detail.id,
                      (cart.find((c) => c.productId === detail.id)?.quantity ||
                        0) + 1,
                    )
                  }
                >
                  Add to bag +
                </button>
                <p className="photo-note">
                  Illustrative lifestyle photograph; demo catalogue.
                </p>
              </div>
            </section>
          </div>
        )}
      </main>
      <footer>
        <b>vendora.</b>
        <span>Independent stores. One connected marketplace.</span>
        <small>GROUP 3 · ADVANCED DATABASE SYSTEMS</small>
      </footer>
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
