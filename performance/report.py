import json,sys,statistics as st
from pathlib import Path
folder=Path(sys.argv[1])
def read(n): return json.loads((folder/(n+'.json')).read_text())
rounds=[read('round'+str(i)) for i in range(1,4)]
lab=read('lab')
def identify(sql):
    s=sql.lower().replace(chr(96),'').replace(' ','')
    for term,name in [('count(distinctrow','product_view_funnel'),('notexists','abandoned_checkouts'),('fromeventswhereevent_type','events_by_type_store'),('fromeventswhereuth',''),('fromeventswherestore_id','events_by_type_store'),('fromeventswheresession_id','events_for_session'),('whereorder_number','order_by_number'),('frompaymentspjoin','refunds_report'),('avg(total)','store_dashboard_kpis'),('sum(oi.quantity)','top_products_store'),('shipping_city','order_search_by_city'),('andstatus=','store_orders_by_status'),('date(created_at)','daily_revenue_platform'),('fromorderswherestore_id','recent_orders_store')]:
        if term in s:return name
    raise ValueError(s)
by={}
for r in rounds:
    for q in r['all_digests']:
        if 'MAX_EXECUTION_TIME' in q['query']:by.setdefault(q['digest'],[]).append(q)
top=sorted(by.values(),key=lambda xs:-sum(x['total_ms'] for x in xs))[:10]
lines=['# DB102 | Dana | shopdb | 12 Dec 2026','',
'MySQL 8.0.46 Ubuntu, 2 vCPUs, 3.8 GiB RAM, 1 GiB buffer pool. 200 stores, 1,200,006 orders and 8,800,035 events at baseline. The initial count was 8,800,016 events. An excluded pilot added 19 rows and revealed an invalid payments.store_id reference. The corrected refunds query joins orders via order_id.','',
'Three 60-second submission windows, eight workers, seed 1, 21 kit operations over SSH. Active statements finish after each window. Times below are digest counter differences summed across windows. p95 is the median of three client p95 values (ms), including timeouts. Counts include failed attempts. The mixed workload adds events. No server counters were reset.','',
'|Query|Calls|Total s|Mean ms|p95 ms|Examined|Sent|Ratio|Temp|Sorted|No index|Timeouts|','|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
names=[]
for xs in top:
    name=identify(xs[0]['query']);names.append(name)
    def total(k):return sum(x[k] for x in xs)
    p=st.median(r['client_p95_ms'][name] for r in rounds if name in r['client_p95_ms'])
    ratio=round(total('examined')/total('sent'),2) if total('sent') else 'n/a'
    lines.append(f"|{name}|{total('calls')}|{total('total_ms')/1000:.2f}|{total('total_ms')/total('calls'):.2f}|{p:.2f}|{total('examined')}|{total('sent')}|{ratio}|{total('tmp_tables')}|{total('sort_rows')}|{total('no_index')}|{sum(r['timeouts'].get(name,0) for r in rounds)}|")
assert len(set(names))==10
lines+=['','## Fixed-parameter reads','', 'Median of three client timings in ms. Before uses shopdb. After uses indexed copies in dana_lab, measured after each relevant index. Network latency, cache and physical layout affect this comparison. CREATE TABLE LIKE does not copy foreign keys. Plans below come from separate instrumented executions.','', '|Query|Before|After|Change in latency|','|---|---:|---:|---:|']
for n in names:
    if n not in lab:continue
    a=read(n)['median_ms'];b=lab[n]['median']
    lines.append(f'|{n}|{a:.2f}|{b:.2f}|{100*(b/a-1):+.1f}%|')
if 'events_month' in lab:
    lines+=['','## Write tax and visibility','', '50,000 rows per temporary table, three trials, cumulative session, store and product indexes.']
    for i in range(4):
        med=st.median(lab[f'write_{j}_{i}'] for j in range(3))
        if not i:base=med
        lines.append(f'- {i} indexes = {med:.1f} ms ({100*(med/base-1):+.1f}% vs zero).')
    lines+=['',f"Order number, invisible {lab['invisible']['median']:.2f} ms vs visible {lab['order_by_number']['median']:.2f} ms. Visibility restored.",'','## T06 | September 6–12, 2026','', 'Identical projections (id, store, time, type), composite primary keys, same grouped result. Month boundaries follow the kit calendar.']
    for n in ['events_dates','events_month']:
        row=lab[n]
        lines.append(f"- {n} — unbounded partitions {row['all_parts']}, bounded {row['week_parts']}, median {st.median(x[0] for x in row['samples']):.2f} ms.")
for n in names:
    lines+=['','## '+n,'','Before','```',read(n)['samples'][1]['plan'][0][0],'```']
    if n in lab:lines+=['After','```',lab[n]['plan'][0][0],'```']
(folder/'Tuning.md').write_text('\n'.join(lines),encoding='utf8')
print(names)
