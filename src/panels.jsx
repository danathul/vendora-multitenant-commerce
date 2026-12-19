import React, { useEffect, useState } from "react";
import { Badge, date, formData, money } from "./ui.jsx";

// Each panel gets api(path, method, body), run(fn) which shows errors, and toast(text).

export function Profile({ api, run, toast, onName }) {
  const [me, setMe] = useState(null);
  useEffect(() => {
    run(async () => setMe(await api("/profile")));
  }, []);
  if (!me) return null;
  return (
    <>
      <h1 className="page-title">Your profile</h1>
      <div className="split">
        <section className="card">
          <h2>Addresses</h2>
          {me.addresses.map((a) => (
            <div className="line" key={a.id}>
              <span>
                {a.address}
                <small className="block muted">
                  {[a.city, a.country].filter(Boolean).join(", ")}
                </small>
              </span>
              <button
                className="link"
                onClick={() =>
                  run(async () => {
                    setMe(await api("/profile/addresses/" + a.id, "DELETE"));
                    toast("Address removed");
                  })
                }
              >
                Remove
              </button>
            </div>
          ))}
          {!me.addresses.length && (
            <p className="muted">
              No saved address yet. Saved addresses can be chosen at checkout.
            </p>
          )}
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              let f = e.target,
                d = formData(e);
              run(async () => {
                setMe(await api("/profile/addresses", "POST", d));
                f.reset();
                toast("Address saved");
              });
            }}
          >
            <label>
              New address
              <input name="address" required minLength={8} maxLength={300} />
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
            <button className="ghost">Add address</button>
          </form>
        </section>
        <aside className="card">
          <h2>Details</h2>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              let d = formData(e);
              run(async () => {
                let saved = await api("/profile", "PUT", d);
                setMe(saved);
                onName(saved.name);
                toast("Profile saved");
              });
            }}
          >
            <label>
              Email
              <input value={me.email} disabled />
            </label>
            <label>
              Full name
              <input
                name="name"
                defaultValue={me.name}
                required
                maxLength={120}
              />
            </label>
            <label>
              Phone
              <input name="phone" defaultValue={me.phone} maxLength={30} />
            </label>
            <button className="primary">Save</button>
          </form>
        </aside>
      </div>
    </>
  );
}

const STATUSES =
  "PENDING PAID FULFILLED SHIPPED DELIVERED CANCELLED REFUNDED".split(" ");

export function Sales({ api, run, store }) {
  const [data, setData] = useState(null),
    [filter, setFilter] = useState({ from: "", to: "", status: "" });
  const load = (f) =>
    run(async () => {
      let found = await api(
        "/merchant/sales?" + new URLSearchParams({ store: store.id, ...f }),
      );
      setData(found);
      setFilter({ from: found.from, to: found.to, status: f.status });
    });
  useEffect(() => {
    load({ from: "", to: "", status: "" });
  }, [store.id]);
  if (!data) return null;
  const field = (name) => ({
    value: filter[name],
    onChange: (e) => setFilter({ ...filter, [name]: e.target.value }),
  });
  return (
    <section className="card">
      <h2>Sales</h2>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          load(filter);
        }}
      >
        <input type="date" aria-label="From" required {...field("from")} />
        <input type="date" aria-label="To" required {...field("to")} />
        <select aria-label="Status" {...field("status")}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s.charAt(0) + s.slice(1).toLowerCase()}
            </option>
          ))}
        </select>
        <button className="primary">Show</button>
      </form>
      <p className="note">
        <b>{money(data.revenue, data.currency)}</b> from{" "}
        {data.orderCount.toLocaleString("en")} orders, without cancelled and
        refunded ones.
      </p>
      <div className="row wrap-row">
        {data.totals.map((t) => (
          <span key={t.status}>
            <Badge status={t.status} /> {t.orders.toLocaleString("en")} ·{" "}
            {money(t.total, data.currency)}
          </span>
        ))}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Order</th>
              <th>Date (UTC)</th>
              <th>Status</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {data.orders.map((o) => (
              <tr key={o.id}>
                <td>{o.orderNumber}</td>
                <td>{date(o.createdAt, "UTC")}</td>
                <td>
                  <Badge status={o.status} />
                </td>
                <td>{money(o.total, o.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!data.orders.length && <p className="muted">No orders here.</p>}
      {data.orders.length === 25 && (
        <p className="muted">The 25 newest are listed.</p>
      )}
    </section>
  );
}

export function StoreProfile({ api, run, toast, store }) {
  return (
    <section className="card">
      <h2>Store profile</h2>
      <form
        key={store.id}
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          let d = formData(e);
          run(async () => {
            await api("/merchant/store?store=" + store.id, "PUT", d);
            toast("Store profile saved");
          });
        }}
      >
        <label>
          Description
          <textarea
            name="description"
            rows={2}
            maxLength={500}
            defaultValue={store.description}
          />
        </label>
        <label>
          Logo address <span className="hint">starts with https://</span>
          <input
            name="logo"
            type="url"
            pattern="https://.*"
            defaultValue={store.logo}
          />
        </label>
        <div>
          <button className="ghost">Save profile</button>
        </div>
      </form>
    </section>
  );
}

export function Users({ api, run, toast, me }) {
  const [users, setUsers] = useState([]),
    [q, setQ] = useState("");
  const load = () =>
    run(async () =>
      setUsers(await api("/admin/users?q=" + encodeURIComponent(q))),
    );
  useEffect(() => {
    load();
  }, []);
  return (
    <section className="card">
      <h2>User accounts</h2>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          load();
        }}
      >
        <input
          aria-label="Search users"
          placeholder="Name or email"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button className="primary">Search</button>
      </form>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>User</th>
              <th>Role</th>
              <th>Since</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => {
              let next = u.status === "ACTIVE" ? "BLOCKED" : "ACTIVE";
              return (
                <tr key={u.id}>
                  <td>
                    <b>{u.name}</b>
                    <small className="block muted">{u.email}</small>
                  </td>
                  <td>{u.role.toLowerCase()}</td>
                  <td>{date(u.createdAt)}</td>
                  <td>
                    <Badge status={u.status} />
                  </td>
                  <td>
                    {u.id !== me.id && (
                      <button
                        className="link"
                        onClick={() =>
                          run(async () => {
                            await api("/admin/users/" + u.id, "POST", {
                              status: next,
                            });
                            await load();
                            toast(
                              next === "BLOCKED"
                                ? "User blocked"
                                : "User unblocked",
                            );
                          })
                        }
                      >
                        {next === "BLOCKED" ? "Block" : "Unblock"}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!users.length && <p className="muted">No users found.</p>}
      {users.length === 50 && (
        <p className="muted">The 50 newest are listed. Search for others.</p>
      )}
    </section>
  );
}

export function Categories({ api, run, toast, categories, reload }) {
  return (
    <section className="card">
      <h2>Categories</h2>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          let f = e.target,
            d = formData(e);
          run(async () => {
            await api("/admin/categories", "POST", d);
            await reload();
            f.reset();
            toast("Category added");
          });
        }}
      >
        <input name="name" placeholder="New category" required maxLength={60} />
        <button className="primary">Add</button>
      </form>
      <div className="table-wrap">
        <table>
          <tbody>
            {categories.map((c) => (
              <tr key={c.id}>
                <td>
                  <form
                    className="row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      let d = formData(e);
                      run(async () => {
                        let r = await api(
                          "/admin/categories/" + encodeURIComponent(c.id),
                          "PUT",
                          d,
                        );
                        await reload();
                        toast(`Renamed on ${r.products} products`);
                      });
                    }}
                  >
                    <input
                      name="name"
                      aria-label={"Name of " + c.name}
                      defaultValue={c.name}
                      required
                      maxLength={60}
                    />
                    <button className="ghost small">Rename</button>
                    <button
                      type="button"
                      className="link"
                      onClick={() =>
                        run(async () => {
                          await api(
                            "/admin/categories/" + encodeURIComponent(c.id),
                            "DELETE",
                          );
                          await reload();
                          toast("Category removed");
                        })
                      }
                    >
                      Remove
                    </button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const short = (v, unit = "") => {
  if (v === null || v === undefined) return "unknown";
  let digits = v >= 100 || Number.isInteger(v) ? 0 : v >= 1 ? 1 : 2;
  return (
    v.toLocaleString("en", { maximumFractionDigits: digits }) +
    (unit === "%" ? "%" : unit ? "\u00a0" + unit : "")
  );
};
const clock = (t) =>
  new Date(t).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

// One measure per chart: a line over the last hour, with the value under the pointer.
function Trend({ title, samples, name, unit }) {
  const [at, setAt] = useState(null);
  const W = 320,
    H = 96,
    values = samples.map((s) => s[name] ?? 0),
    top = Math.max(...values, 1) * 1.1,
    x = (i) => (samples.length > 1 ? (i * W) / (samples.length - 1) : 0),
    y = (v) => H - (v / top) * H,
    i = at === null ? samples.length - 1 : Math.min(at, samples.length - 1);
  return (
    <figure className="trend">
      <figcaption>
        <small>{title}</small>
        <b>{short(values[i], unit)}</b>
        <small className="muted">{clock(samples[i].at)}</small>
      </figcaption>
      <svg
        viewBox={`0 -4 ${W} ${H + 8}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${title}: now ${short(values.at(-1), unit)}, highest ${short(Math.max(...values), unit)}`}
        onPointerMove={(e) => {
          let box = e.currentTarget.getBoundingClientRect();
          setAt(
            Math.max(
              0,
              Math.round(
                ((e.clientX - box.left) / box.width) * (samples.length - 1),
              ),
            ),
          );
        }}
        onPointerLeave={() => setAt(null)}
      >
        <line x1="0" x2={W} y1={H} y2={H} className="axis" />
        {at !== null && (
          <line x1={x(i)} x2={x(i)} y1="0" y2={H} className="axis" />
        )}
        <polyline points={values.map((v, k) => `${x(k)},${y(v)}`).join(" ")} />
      </svg>
      <small className="muted">
        {clock(samples[0].at)} – {clock(samples.at(-1).at)} · highest{" "}
        {short(Math.max(...values), unit)}
      </small>
    </figure>
  );
}

const CHECK_ICON = { OK: "✓", WARNING: "!", CRITICAL: "✕", UNKNOWN: "?" };

export function Operations({ api, run }) {
  const [ops, setOps] = useState(null),
    [health, setHealth] = useState(null);
  useEffect(() => {
    let load = async () => {
      setOps(await api("/admin/ops"));
      // 503 (something is down) is an answer here, not an error
      setHealth(await (await fetch("/api/health")).json());
    };
    run(load);
    let timer = setInterval(() => load().catch(() => {}), 10000);
    return () => clearInterval(timer);
  }, []);
  if (!ops) return null;
  const active = ops.checks.filter(c => c.state !== "OK");
  const down = Object.entries(health || {}).filter(([,s]) => s !== "up");
  return (
    <>
      <section className="card">
        <h2>Services</h2>
        <div className="row wrap-row">
          {health &&
            Object.entries(health).map(([name, state]) => (
              <span key={name}>
                {name} <Badge status={state.toUpperCase()} />
              </span>
            ))}
        </div>
        <p className="note">
          MySQL {ops.server.version} · {ops.server.database} · buffer pool{" "}
          {ops.server.bufferPoolMb} MB · up {short(ops.server.uptimeHours, "h")}{" "}
          ·{" "}
          {ops.server.durable
            ? "durable commits on"
            : "durable commits are OFF: run sql/t05_t07_server_settings.sql"}
        </p>
      </section>

      <section className="card">
        <h2>Alerts</h2>
        <div role="status" aria-live="polite">
          {!active.length && health && !down.length && <p>All nine checks are within limits. All services are up.</p>}
          {down.map(([name]) => <p key={name}><Badge status="CRITICAL" /> {name} is unavailable</p>)}
          {active.map(c => <p key={c.key}><Badge status={c.state} /> {c.label} · {c.state === "UNKNOWN" ? "Waiting for data or monitoring permissions" : short(c.value,c.unit)}</p>)}
        </div>
        <details open>
          <summary>Recent changes · current server session</summary>
          {!ops.alerts?.length && <p className="note">No threshold changes recorded yet.</p>}
          {ops.alerts?.slice(0,10).map(a => <p key={a.at+a.key}>{new Date(a.at).toLocaleTimeString()} · {a.label} · {a.previous} → <Badge status={a.state} /> {short(a.value,a.unit)}</p>)}
        </details>
      </section>
      <section className="card">
        <h2>Checks</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Check</th>
                <th>Now</th>
                <th>Warning from</th>
                <th>Critical from</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {ops.checks.map((c) => (
                <tr key={c.key}>
                  <td>{c.label}</td>
                  <td>{short(c.value, c.unit)}</td>
                  <td className="muted">{short(c.warn, c.unit)}</td>
                  <td className="muted">{short(c.bad, c.unit)}</td>
                  <td>
                    <Badge status={c.state} icon={CHECK_ICON[c.state]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2>Last hour</h2>
        {ops.samples.length > 1 ? (
          <div className="trends">
            <Trend
              title="Database statements per second"
              name="qps"
              samples={ops.samples}
            />
            <Trend
              title="API requests per second"
              name="apiRps"
              samples={ops.samples}
            />
            <Trend
              title="API answer time, p95"
              name="apiP95"
              unit="ms"
              samples={ops.samples}
            />
            <Trend
              title="Page requests that read the disk"
              name="diskReadPct"
              unit="%"
              samples={ops.samples}
            />
          </div>
        ) : (
          <p className="muted">
            The first values appear 20 seconds after the API starts.
          </p>
        )}
      </section>

      <section className="card">
        <h2>Statements that cost the most time</h2>
        {ops.statements ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Statement</th>
                  <th>Runs</th>
                  <th>Total</th>
                  <th>Average</th>
                  <th>p95</th>
                  <th>Rows read</th>
                </tr>
              </thead>
              <tbody>
                {ops.statements.map((s, i) => (
                  <tr key={i}>
                    <td>
                      <code>{s.text}</code>
                    </td>
                    <td>{short(s.count)}</td>
                    <td>{short(s.totalS, "s")}</td>
                    <td>{short(s.avgMs, "ms")}</td>
                    <td>{short(s.p95Ms, "ms")}</td>
                    <td>{short(Math.round(s.examined))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">
            This login may not read them. Run sql/t09_monitoring.sql and set
            MONITOR_DATABASE_URL.
          </p>
        )}
      </section>

      <section className="card">
        <h2>Largest tables</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Table</th>
                <th>Rows (estimate)</th>
                <th>Data</th>
                <th>Indexes</th>
              </tr>
            </thead>
            <tbody>
              {ops.tables.map((t) => (
                <tr key={t.name}>
                  <td>{t.name}</td>
                  <td>{short(t.rows)}</td>
                  <td>{short(t.dataMb, "MB")}</td>
                  <td>{short(t.indexMb, "MB")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
