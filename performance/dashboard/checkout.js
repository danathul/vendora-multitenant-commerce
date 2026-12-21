{
  const tab = document.createElement("button");
  tab.textContent = "Checkout · Azure";
  nav.children[0].after(tab);
  nav.addEventListener("click", e => {
    if (e.target !== tab) tab.classList.remove("active");
  }, true);
  const seconds = ms => (Math.round(ms) / 1000).toFixed(3) + " s";
  tab.onclick = async () => {
    for (const b of nav.children) b.classList.toggle("active", b === tab);
    $("#metrics").replaceChildren();
    $("#export").hidden = true;
    $(".badge").textContent = "●  Saved evidence";
    $(".title small").textContent = "Azure · shopdb_full · 21 Dec 2026";
    $("footer").textContent = "Recorded API responses over SSH · shared-api-{full,optimized,colocated}.json";
    view.innerHTML = "<section>Loading recorded timings…</section>";
    const panel = view.firstChild;
    try {
      const res = await fetch("checkout-evidence");
      if (!res.ok) throw Error();
      const runs = await res.json();
      if (!panel.isConnected) return;
      const [base, previous, tuned] = runs;
      view.innerHTML = `<div class="grid"><section>
        <div class="flex"><h2>Before & after</h2>${select(["Checkout","Cancellation"],"operation")}</div>
        <p>Compare against baseline · <select id="placement" aria-label="API placement"><option>Azure API · v2</option><option>Laptop API · v1</option></select></p>
        <div id="comparison" aria-live="polite"></div>
        <p>One order per version · same store, product and quantity. Network and server load may differ.</p>
        <details><summary>Verify orders & stock</summary>${runs.map(({test:t,utc}) =>
          `<p>${utc.slice(11,19)} UTC · #${t.order_id} · Store ${t.store} · Product ${t.product} × ${t.quantity}<br>
          ${t.status.join(" → ")} · Stock ${t.stock_before_checkout_after_cancel.join(" → ")} · Payments ${t.payment_rows}</p>`).join("")}</details>
        <details><summary>What changed?</summary><p>The API reuses saved rows instead of reading the order back after commit. Local traces showed 28 → 21 → 18 SQL statements excluding event logging. V2 also moved Express and Redis next to MySQL on Azure. Only the HTTP request crossed the SSH tunnel. Cancellation code was unchanged.</p></details>
        </section><section><div class="flex"><h2>Timing targets</h2>${select(["Median","Slowest"],"statistic")}</div>
        <p>Final submission targets · API timings only. Targets use the Azure API for checkout and the initial laptop API for reads. Expand a row for samples in ms.</p>
        <div id="targets" aria-live="polite"></div></section></div>`;
      function compare() {
        const cancel = $("#operation").selectedIndex === 1;
        const [a,b] = [base, $("#placement").selectedIndex ? previous : tuned].map(r => r.requests[cancel ?
          "POST /api/orders/" + r.test.order_id + "/cancel" : "POST /api/checkout"].ms[0]);
        const max = Math.max(a,b);
        $("#comparison").innerHTML = `<h3>${Math.abs(100*(a-b)/a).toFixed(1)}% ${a>b?"less time":"more time"}</h3>
          <p>Before · ${a.toFixed(1)} ms</p>${bar(a/max*100,"#efac82")}
          <p>After · ${b.toFixed(1)} ms</p>${bar(b/max*100)}
          <p>${seconds(Math.abs(a-b))} ${a>b?"saved":"added"}</p>
          <div class="tile">${cancel?"No separate cancellation target recorded":b>=1000?seconds(b-1000)+" above the 1 s threshold":"Under 1 s"}</div>`;
      }
      function targets() {
        const rows = [
          ["Checkout · Azure API",1000,tuned.requests["POST /api/checkout"]],
          ...[["Store 1","products?store=1&limit=24"],["Store 150","products?store=150&limit=24"],
            ["Search · MySQL","products?q=Earbuds&limit=24"],["Merchant","merchant"],
            ["Sales · 30 days","merchant/sales?from=2026-08-14&to=2026-09-12"],
            ["Sales · year","merchant/sales?from=2025-09-13&to=2026-09-12"],
            ["Admin stores","admin/stores"],["Operations","admin/ops"]]
            .map(([label,path])=>[label,label.startsWith("Store")?1000:2000,base.requests["GET /api/"+path]])
        ];
        $("#targets").innerHTML = rows.map(([label,limit,r])=>{
          const value = $("#statistic").selectedIndex ? Math.max(...r.ms) : r.median_ms;
          const ok = value < limit;
          return `<details style="padding:9px 0;border-bottom:1px solid #eeeaf7">
            <summary style="cursor:pointer">${label} · ${seconds(value)} <b style="color:${ok?"#12694e":"#a53d25"}">${ok?"Pass":"Miss"} · &lt; ${limit/1000}s</b></summary>
            <p>${r.ms.join(" · ")} ms</p></details>`;
        }).join("");
      }
      $("#placement").onchange = compare;
      $("#operation").onchange = compare;
      $("#statistic").onchange = targets;
      compare(); targets();
    } catch {
      if (panel.isConnected) panel.textContent = "Evidence unavailable. Sign in as admin and reopen Checkout · Azure.";
    }
  };
}
