from measure import *
from report import folder,lines,lab,names,read,rounds
after=[read('after'+str(i)) for i in range(1,4)]
audit=read('audit')
assert audit['original']==read('indexes')
lines+=['','## Mixed workload replay and index review','',
'Identical client settings and seed, three more one-minute windows. The replay inserts only into dana_lab. Faster completion changes the operation count and mix. Counts below include timed-out calls. Compare total throughput alongside latency.','',
'|Phase|Calls per window|Timeouts|Client errors|','|---|---|---:|---:|']
for label,rs in [('Before',rounds),('After',after)]:
    calls=[sum(x['calls'] for x in r['all_digests'] if 'MAX_EXECUTION_TIME' in x['query'] or x['query'].startswith('INSERT')) for r in rs]
    lines.append(f"|{label}|{calls}|{sum(sum(r['timeouts'].values()) for r in rs)}|{sum(sum(r['errors'].values()) for r in rs)}|")
lines+=['','### Index decisions','',
'The baseline used the kit indexes. The laboratory added one secondary index at a time. We kept equality predicates first and used range or ordering columns next. No production keys were removed. Keep the session and order-number lookups as first priorities. Evaluate small dashboard gains against write cost before adopting all candidates.','',
'|Index|Purpose and cost tradeoff|Reads during replay|Build seconds|','|---|---|---:|---:|']
reasons={'session':'Session equality then time order. Event type covers the anti-join probe but adds width.',
'store':'Store and date range for event grouping. Session and type avoid extra row lookups.',
'product':'Product and event type equality with session for distinct counting. Wide key on every new event.',
'number':'Exact order lookup. Nonunique to avoid imposing a new business constraint.',
'refund':'Refund status then time. Order and amount cover the join and sum at extra storage cost.',
'recent':'Store then time for latest orders, KPIs and product ranking. Total covers the KPI sum.',
'status':'Store and status before date. Does not replace store and time when status is absent.',
'city':'Store and shipping city then time. Outside top ten, defer pending more evidence.',
'daily':'Date first for platform-wide reporting. Outside top ten, defer pending more evidence.'}
for key,why in reasons.items():
    idx='ix_dana_'+key
    usage=next((v for k,v in audit['reads'].items() if k.endswith('.'+idx)),'unavailable')
    lines.append(f"|{idx}|{why}|{usage}|{lab[idx]/1000:.2f}|")
lines+=['','Read counts are index fetches, not statement counts. A zero is evidence only for this window. The fallback prefix audit uses information_schema.statistics because the sys redundant view was inaccessible. Overlap is a review signal, not permission to drop a constraint.','', 'Prefix overlaps (table, candidate, longer key): '+str(audit['overlaps']), '','Zero-read indexes in measured window: '+str([k for k,v in audit['reads'].items() if v==0]),'','Index storage by table (bytes, MySQL estimates): '+str({t:i for t,d,i in audit['sizes']}),'','shopdb index names, ordered columns and visibility matched the baseline after the replay. The projected partition copies each contained 8,800,095 rows. The original data received 79 kit events between the initial count and the copy.','',
'Limitations: no cold-cache claim, no zero-latency network assumption. Write tax measured for three cumulative event indexes only. No isolated write estimate for orders or payments. The lab copies omit foreign key enforcement. A one-minute load window can miss rare queries. Report reads use the same parameter values and different physical copies.']
(folder/'Tuning.md').write_text('\n'.join(lines),encoding='utf8')
print('\n'.join(lines[-24:]))
