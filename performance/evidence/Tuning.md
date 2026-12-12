# DB102 | Dana | shopdb | 12 Dec 2026

MySQL 8.0.46 Ubuntu, 2 vCPUs, 3.8 GiB RAM, 1 GiB buffer pool. 200 stores, 1,200,006 orders and 8,800,035 events at baseline. The initial count was 8,800,016 events. An excluded pilot added 19 rows and revealed an invalid payments.store_id reference. The corrected refunds query joins orders via order_id.

Three 60-second submission windows, eight workers, seed 1, 21 kit operations over SSH. Active statements finish after each window. Times below are digest counter differences summed across windows. p95 is the median of three client p95 values (ms), including timeouts. Counts include failed attempts. The mixed workload adds events. No server counters were reset.

|Query|Calls|Total s|Mean ms|p95 ms|Examined|Sent|Ratio|Temp|Sorted|No index|Timeouts|
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|events_for_session|30|582.96|19432.04|20077.63|263166207|115|2288401.8|0|115|30|6|
|product_view_funnel|12|215.20|17933.72|20014.11|105600775|12|8800064.58|12|0|12|0|
|order_by_number|69|203.62|2951.08|3340.46|82800414|69|1200006.0|0|0|69|0|
|events_by_type_store|13|177.12|13624.46|16707.07|114400861|88|1300009.78|13|0|13|0|
|abandoned_checkouts|5|96.18|19235.26|20107.77|61184937|2|30592468.5|5|0|5|3|
|refunds_report|18|50.36|2797.56|3184.24|21581304|360|59948.07|18|360|18|0|
|recent_orders_store|66|21.76|329.72|1340.45|2110149|1320|1598.6|0|1320|0|0|
|store_dashboard_kpis|60|19.26|320.93|1302.68|2406990|60|40116.5|0|0|0|0|
|top_products_store|39|13.84|354.79|1524.32|1435185|390|3679.96|39|390|0|0|
|store_orders_by_status|54|12.98|240.35|1590.95|1332186|2148|620.2|0|2148|0|0|

## Fixed-parameter reads

Median of three client timings in ms. Before uses shopdb. After uses indexed copies in dana_lab, measured after each relevant index. Network latency, cache and physical layout affect this comparison. CREATE TABLE LIKE does not copy foreign keys. Plans below come from separate instrumented executions.

|Query|Before|After|Change in latency|
|---|---:|---:|---:|
|events_for_session|2325.07|71.05|-96.9%|
|product_view_funnel|2328.56|70.43|-97.0%|
|order_by_number|389.80|72.78|-81.3%|
|events_by_type_store|2001.92|70.68|-96.5%|
|abandoned_checkouts|9984.83|72.47|-99.3%|
|refunds_report|386.33|88.15|-77.2%|
|recent_orders_store|85.44|71.85|-15.9%|
|store_dashboard_kpis|82.57|71.37|-13.6%|
|top_products_store|84.76|74.32|-12.3%|
|store_orders_by_status|85.67|73.10|-14.7%|

## Write tax and visibility

50,000 rows per temporary table, three trials, cumulative session, store and product indexes.
- 0 indexes = 275.5 ms (+0.0% vs zero).
- 1 indexes = 486.5 ms (+76.6% vs zero).
- 2 indexes = 532.1 ms (+93.1% vs zero).
- 3 indexes = 660.6 ms (+139.8% vs zero).

Order number, invisible 405.23 ms vs visible 72.78 ms. Visibility restored.

## T06 | September 6–12, 2026

Identical projections (id, store, time, type), composite primary keys, same grouped result. Month boundaries follow the kit calendar.
- events_dates — unbounded partitions None, bounded None, median 1847.97 ms.
- events_month — unbounded partitions old_rows,july,august,september,rest, bounded september, median 120.50 ms.

## events_for_session

Before
```
-> Sort: `events`.occurred_at  (cost=888858 rows=8.75e+6) (actual time=2604..2604 rows=5 loops=1)
    -> Filter: (`events`.session_id = '2537fd4b3abd999d6c541d5730d5908c')  (cost=888858 rows=8.75e+6) (actual time=562..2604 rows=5 loops=1)
        -> Table scan on events  (cost=888858 rows=8.75e+6) (actual time=0.159..2116 rows=8.8e+6 loops=1)

```
After
```
-> Index lookup on events using ix_dana_session (session_id='2537fd4b3abd999d6c541d5730d5908c'), with index condition: (`events`.session_id = '2537fd4b3abd999d6c541d5730d5908c')  (cost=4.26 rows=5) (actual time=0.0481..0.0505 rows=5 loops=1)

```

## product_view_funnel

Before
```
-> Aggregate: count(distinct `events`.session_id)  (cost=901361 rows=1) (actual time=2623..2623 rows=1 loops=1)
    -> Filter: ((`events`.event_type = 'product_view') and (`events`.product_id = 10477))  (cost=888858 rows=125032) (actual time=8.67..2623 rows=91 loops=1)
        -> Table scan on events  (cost=888858 rows=8.75e+6) (actual time=0.296..1749 rows=8.8e+6 loops=1)

```
After
```
-> Aggregate: count(distinct `events`.session_id)  (cost=20.8 rows=1) (actual time=0.0897..0.0898 rows=1 loops=1)
    -> Filter: (`events`.event_type = 'product_view')  (cost=11.7 rows=91) (actual time=0.0181..0.0515 rows=91 loops=1)
        -> Covering index lookup on events using ix_dana_product (product_id=10477, event_type='product_view')  (cost=11.7 rows=91) (actual time=0.0164..0.037 rows=91 loops=1)

```

## order_by_number

Before
```
-> Filter: (orders.order_number = 'S138-00000229')  (cost=121431 rows=119180) (actual time=69..366 rows=1 loops=1)
    -> Table scan on orders  (cost=121431 rows=1.19e+6) (actual time=0.132..303 rows=1.2e+6 loops=1)

```
After
```
-> Index lookup on orders using ix_dana_number (order_number='S138-00000229')  (cost=0.35 rows=1) (actual time=0.0225..0.0242 rows=1 loops=1)

```

## events_by_type_store

Before
```
-> Table scan on <temporary>  (actual time=2281..2281 rows=7 loops=1)
    -> Aggregate using temporary table  (actual time=2281..2281 rows=7 loops=1)
        -> Filter: ((`events`.store_id = 30) and (`events`.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 1 day))))  (cost=888858 rows=291711) (actual time=2277..2281 rows=150 loops=1)
            -> Table scan on events  (cost=888858 rows=8.75e+6) (actual time=0.144..1892 rows=8.8e+6 loops=1)

```
After
```
-> Table scan on <temporary>  (actual time=0.208..0.209 rows=7 loops=1)
    -> Aggregate using temporary table  (actual time=0.207..0.207 rows=7 loops=1)
        -> Filter: ((`events`.store_id = 30) and (`events`.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 1 day))))  (cost=33.7 rows=150) (actual time=0.0253..0.0891 rows=150 loops=1)
            -> Covering index range scan on events using ix_dana_store over (store_id = 30 AND '2026-09-12 00:00:00.000' <= occurred_at)  (cost=33.7 rows=150) (actual time=0.0227..0.0689 rows=150 loops=1)

```

## abandoned_checkouts

Before
```
-> Aggregate: count(0)  (cost=72.9e+9 rows=1) (actual time=10893..10893 rows=1 loops=1)
    -> Nested loop antijoin  (cost=36.5e+9 rows=365e+9) (actual time=10890..10893 rows=1 loops=1)
        -> Filter: ((e.event_type = 'checkout_started') and (e.store_id = 30) and (e.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 1 day))))  (cost=892759 rows=41673) (actual time=3110..3116 rows=20 loops=1)
            -> Table scan on e  (cost=892759 rows=8.75e+6) (actual time=0.223..2350 rows=8.8e+6 loops=1)
        -> Single-row index lookup on <subquery2> using <auto_distinct_key> (session_id=e.session_id)  (cost=1.77e+6..1.77e+6 rows=1) (actual time=389..389 rows=0.95 loops=20)
            -> Materialize with deduplication  (cost=1.77e+6..1.77e+6 rows=8.75e+6) (actual time=7777..7777 rows=1.2e+6 loops=1)
                -> Filter: (x.session_id is not null)  (cost=892759 rows=8.75e+6) (actual time=0.174..2611 rows=1.2e+6 loops=1)
                    -> Filter: (x.event_type = 'order_placed')  (cost=892759 rows=8.75e+6) (actual time=0.173..2550 rows=1.2e+6 loops=1)
                        -> Table scan on x  (cost=892759 rows=8.75e+6) (actual time=0.17..1923 rows=8.8e+6 loops=1)

```
After
```
-> Aggregate: count(0)  (cost=73.6 rows=1) (actual time=0.328..0.328 rows=1 loops=1)
    -> Nested loop antijoin  (cost=64.9 rows=86.6) (actual time=0.159..0.324 rows=1 loops=1)
        -> Filter: ((e.event_type = 'checkout_started') and (e.store_id = 30) and (e.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 1 day))))  (cost=33.7 rows=21.4) (actual time=0.0274..0.0899 rows=20 loops=1)
            -> Covering index range scan on e using ix_dana_store over (store_id = 30 AND '2026-09-12 00:00:00.000' <= occurred_at AND 'checkout_started' <= event_type)  (cost=33.7 rows=150) (actual time=0.019..0.0692 rows=150 loops=1)
        -> Filter: (x.event_type = 'order_placed')  (cost=4.33 rows=4.04) (actual time=0.0115..0.0115 rows=0.95 loops=20)
            -> Covering index lookup on x using ix_dana_session (session_id=e.session_id)  (cost=4.33 rows=4.04) (actual time=0.0104..0.011 rows=4.95 loops=20)

```

## refunds_report

Before
```
-> Limit: 20 row(s)  (actual time=366..366 rows=20 loops=1)
    -> Sort: refunded DESC, limit input to 20 row(s) per chunk  (actual time=366..366 rows=20 loops=1)
        -> Table scan on <temporary>  (actual time=366..366 rows=189 loops=1)
            -> Aggregate using temporary table  (actual time=366..366 rows=189 loops=1)
                -> Nested loop inner join  (cost=155120 rows=99083) (actual time=356..364 rows=4085 loops=1)
                    -> Filter: ((p.`status` = 'refunded') and (p.created_at >= <cache>(('2026-09-13 00:00:00' - interval 70 day))))  (cost=120441 rows=99083) (actual time=356..358 rows=4085 loops=1)
                        -> Table scan on p  (cost=120441 rows=1.19e+6) (actual time=0.166..289 rows=1.2e+6 loops=1)
                    -> Single-row index lookup on o using PRIMARY (id=p.order_id)  (cost=0.25 rows=1) (actual time=0.00145..0.00147 rows=1 loops=4085)

```
After
```
-> Limit: 20 row(s)  (actual time=10.6..10.6 rows=20 loops=1)
    -> Sort: refunded DESC, limit input to 20 row(s) per chunk  (actual time=10.6..10.6 rows=20 loops=1)
        -> Table scan on <temporary>  (actual time=10.6..10.6 rows=189 loops=1)
            -> Aggregate using temporary table  (actual time=10.6..10.6 rows=189 loops=1)
                -> Nested loop inner join  (cost=4949 rows=4085) (actual time=0.178..9.03 rows=4085 loops=1)
                    -> Filter: ((p.`status` = 'refunded') and (p.created_at >= <cache>(('2026-09-13 00:00:00' - interval 70 day))))  (cost=832 rows=4085) (actual time=0.162..2.29 rows=4085 loops=1)
                        -> Covering index range scan on p using ix_dana_refund over (status = 'refunded' AND '2026-07-05 00:00:00' <= created_at)  (cost=832 rows=4085) (actual time=0.159..1.38 rows=4085 loops=1)
                    -> Single-row index lookup on o using PRIMARY (id=p.order_id)  (cost=0.908 rows=1) (actual time=0.00151..0.00153 rows=1 loops=4085)

```

## recent_orders_store

Before
```
-> Limit: 20 row(s)  (cost=5419 rows=20) (actual time=15.8..15.8 rows=20 loops=1)
    -> Sort: orders.created_at DESC, limit input to 20 row(s) per chunk  (cost=5419 rows=15482) (actual time=15.8..15.8 rows=20 loops=1)
        -> Index lookup on orders using fk_orders_store (store_id=30)  (cost=5419 rows=15482) (actual time=0.501..14.5 rows=8669 loops=1)

```
After
```
-> Limit: 20 row(s)  (cost=5702 rows=20) (actual time=0.785..0.79 rows=20 loops=1)
    -> Index lookup on orders using ix_dana_recent (store_id=30) (reverse)  (cost=5702 rows=16290) (actual time=0.784..0.788 rows=20 loops=1)

```

## store_dashboard_kpis

Before
```
-> Aggregate: count(0), sum(orders.total), avg(orders.total)  (cost=4903 rows=1) (actual time=13.8..13.8 rows=1 loops=1)
    -> Filter: (orders.created_at >= <cache>(('2026-09-13 00:00:00' - interval 1 day)))  (cost=4387 rows=5160) (actual time=13.8..13.8 rows=19 loops=1)
        -> Index lookup on orders using fk_orders_store (store_id=30)  (cost=4387 rows=15482) (actual time=0.511..13.4 rows=8669 loops=1)

```
After
```
-> Aggregate: count(0), sum(orders.total), avg(orders.total)  (cost=6.76 rows=1) (actual time=0.0352..0.0353 rows=1 loops=1)
    -> Filter: ((orders.store_id = 30) and (orders.created_at >= <cache>(('2026-09-13 00:00:00' - interval 1 day))))  (cost=4.86 rows=19) (actual time=0.0196..0.0287 rows=19 loops=1)
        -> Covering index range scan on orders using ix_dana_recent over (store_id = 30 AND '2026-09-12 00:00:00' <= created_at)  (cost=4.86 rows=19) (actual time=0.0171..0.0243 rows=19 loops=1)

```

## top_products_store

Before
```
-> Limit: 10 row(s)  (actual time=16..16 rows=10 loops=1)
    -> Sort: qty DESC, limit input to 10 row(s) per chunk  (actual time=16..16 rows=10 loops=1)
        -> Table scan on <temporary>  (actual time=15.9..15.9 rows=74 loops=1)
            -> Aggregate using temporary table  (actual time=15.9..15.9 rows=74 loops=1)
                -> Nested loop inner join  (cost=29839 rows=12335) (actual time=14.2..15.7 rows=266 loops=1)
                    -> Nested loop inner join  (cost=17874 rows=12335) (actual time=14.2..15.4 rows=266 loops=1)
                        -> Filter: (o.created_at >= <cache>(('2026-09-13 00:00:00' - interval 7 day)))  (cost=4387 rows=5160) (actual time=14.2..14.2 rows=114 loops=1)
                            -> Index lookup on o using fk_orders_store (store_id=30)  (cost=4387 rows=15482) (actual time=0.46..13.8 rows=8669 loops=1)
                        -> Index lookup on oi using fk_items_order (order_id=o.id)  (cost=2.37 rows=2.39) (actual time=0.00939..0.0101 rows=2.33 loops=114)
                    -> Single-row index lookup on p using PRIMARY (id=oi.product_id)  (cost=0.87 rows=1) (actual time=0.00102..0.00104 rows=1 loops=266)

```
After
```
-> Limit: 10 row(s)  (actual time=2.13..2.13 rows=10 loops=1)
    -> Sort: qty DESC, limit input to 10 row(s) per chunk  (actual time=2.13..2.13 rows=10 loops=1)
        -> Table scan on <temporary>  (actual time=2.08..2.09 rows=74 loops=1)
            -> Aggregate using temporary table  (actual time=2.08..2.08 rows=74 loops=1)
                -> Nested loop inner join  (cost=613 rows=272) (actual time=0.0447..1.83 rows=266 loops=1)
                    -> Nested loop inner join  (cost=322 rows=272) (actual time=0.0386..1.52 rows=266 loops=1)
                        -> Filter: ((o.store_id = 30) and (o.created_at >= <cache>(('2026-09-13 00:00:00' - interval 7 day))))  (cost=24.1 rows=114) (actual time=0.0198..0.0789 rows=114 loops=1)
                            -> Covering index range scan on o using ix_dana_recent over (store_id = 30 AND '2026-09-06 00:00:00' <= created_at)  (cost=24.1 rows=114) (actual time=0.0178..0.0558 rows=114 loops=1)
                        -> Index lookup on oi using fk_items_order (order_id=o.id)  (cost=2.38 rows=2.39) (actual time=0.0116..0.0125 rows=2.33 loops=114)
                    -> Single-row index lookup on p using PRIMARY (id=oi.product_id)  (cost=0.97 rows=1) (actual time=981e-6..0.001 rows=1 loops=266)

```

## store_orders_by_status

Before
```
-> Limit: 50 row(s)  (cost=3944 rows=50) (actual time=15.3..15.3 rows=50 loops=1)
    -> Sort: orders.created_at DESC, limit input to 50 row(s) per chunk  (cost=3944 rows=15482) (actual time=15.3..15.3 rows=50 loops=1)
        -> Filter: ((orders.`status` = 'paid') and (orders.created_at >= <cache>(('2026-09-13 00:00:00' - interval 48 day))))  (cost=3944 rows=15482) (actual time=13.9..15.2 rows=102 loops=1)
            -> Index lookup on orders using fk_orders_store (store_id=30)  (cost=3944 rows=15482) (actual time=0.559..14.6 rows=8669 loops=1)

```
After
```
-> Limit: 50 row(s)  (cost=46.2 rows=50) (actual time=0.101..0.257 rows=50 loops=1)
    -> Index range scan on orders using ix_dana_status over (store_id = 30 AND status = 'paid' AND '2026-07-27 00:00:00' <= created_at) (reverse), with index condition: ((orders.`status` = 'paid') and (orders.store_id = 30) and (orders.created_at >= <cache>(('2026-09-13 00:00:00' - interval 48 day))))  (cost=46.2 rows=102) (actual time=0.0999..0.254 rows=50 loops=1)

```

## Mixed workload replay and index review

Identical client settings and seed, three more one-minute windows. The replay inserts only into dana_lab. Faster completion changes the operation count and mix. Counts below include timed-out calls. Compare total throughput alongside latency.

|Phase|Calls per window|Timeouts|Client errors|
|---|---|---:|---:|
|Before|[418, 420, 414]|9|0|
|After|[4843, 4912, 5038]|0|0|

### Index decisions

The baseline used the kit indexes. The laboratory added one secondary index at a time. We kept equality predicates first and used range or ordering columns next. No production keys were removed. Keep the session and order-number lookups as first priorities. Evaluate small dashboard gains against write cost before adopting all candidates.

|Index|Purpose and cost tradeoff|Reads during replay|Build seconds|
|---|---|---:|---:|
|ix_dana_session|Session equality then time order. Event type covers the anti-join probe but adds width.|76456|208.85|
|ix_dana_store|Store and date range for event grouping. Session and type avoid extra row lookups.|564625|155.02|
|ix_dana_product|Product and event type equality with session for distinct counting. Wide key on every new event.|37023|133.57|
|ix_dana_number|Exact order lookup. Nonunique to avoid imposing a new business constraint.|748|26.50|
|ix_dana_refund|Refund status then time. Order and amount cover the join and sum at extra storage cost.|488596|14.02|
|ix_dana_recent|Store then time for latest orders, KPIs and product ranking. Total covers the KPI sum.|811106|12.10|
|ix_dana_status|Store and status before date. Does not replace store and time when status is absent.|24687|11.10|
|ix_dana_city|Store and shipping city then time. Outside top ten, defer pending more evidence.|6830|14.92|
|ix_dana_daily|Date first for platform-wide reporting. Outside top ten, defer pending more evidence.|5041839|10.14|

Read counts are index fetches, not statement counts. A zero is evidence only for this window. The fallback prefix audit uses information_schema.statistics because the sys redundant view was inaccessible. Overlap is a review signal, not permission to drop a constraint.

Prefix overlaps (table, candidate, longer key): []

Zero-read indexes in measured window: ['payments.PRIMARY', 'order_items.PRIMARY', 'order_items.fk_items_product', 'events.PRIMARY', 'customers.PRIMARY', 'stores.PRIMARY', 'stores.fk_stores_tenant', 'events_dates.PRIMARY', 'events_month.PRIMARY']

Index storage by table (bytes, MySQL estimates): {'customers': 24756224, 'events': 1702838272, 'events_dates': 0, 'events_month': 0, 'order_items': 173424640, 'orders': 238567424, 'payments': 104054784, 'products': 409600, 'stores': 32768}

shopdb index names, ordered columns and visibility matched the baseline after the replay. The projected partition copies each contained 8,800,095 rows. The original data received 79 kit events between the initial count and the copy.

Limitations: no cold-cache claim, no zero-latency network assumption. Individual INSERT measurements for all nine candidates follow. The lab copies omit foreign key enforcement. A one-minute load window can miss rare queries. Report reads use the same parameter values and different physical copies.

## Individual index write tax

Each trial inserts the same 50,000 rows into an empty InnoDB temporary table in dana_lab. Three shuffled rounds per table. Each isolated variant retains the original shopdb indexes and adds only one candidate. The combined variant retains every original index plus all candidates. Each insert is checked for row count, ID range and sum. Index creation and checks are outside timing.

Elapsed ms include SSH and client overhead. Tax = 100 × (variant median / baseline median − 1). These are bulk INSERT results on temporary tables without FK enforcement. They do not estimate production redo, single-row commits, updates or deletes. The earlier cumulative events test used a different source and trial order. Do not mix the two baselines.

|Table|Added index|Trial 1 ms|Trial 2 ms|Trial 3 ms|Median ms|Tax|
|---|---|---:|---:|---:|---:|---:|
|orders|baseline|461.25|427.08|424.84|427.08|+0.0%|
|orders|ix_dana_city|572.13|671.24|579.84|579.84|+35.8%|
|orders|ix_dana_daily|494.71|582.79|548.82|548.82|+28.5%|
|orders|ix_dana_number|593.11|654.42|582.53|593.11|+38.9%|
|orders|ix_dana_recent|542.95|495.64|490.22|495.64|+16.1%|
|orders|ix_dana_status|520.47|607.30|573.85|573.85|+34.4%|
|orders|combined|967.38|947.24|1033.74|967.38|+126.5%|
|payments|baseline|357.30|280.27|278.61|280.27|+0.0%|
|payments|ix_dana_refund|385.10|385.35|431.93|385.35|+37.5%|
|events|baseline|257.44|243.93|243.68|243.93|+0.0%|
|events|ix_dana_product|442.29|439.68|416.57|439.68|+80.3%|
|events|ix_dana_session|442.37|504.82|422.42|442.37|+81.4%|
|events|ix_dana_store|310.60|310.58|376.13|310.60|+27.3%|
|events|combined|626.99|723.81|622.96|626.99|+157.0%|

orders baseline: PRIMARY, fk_orders_customer, fk_orders_store
- ix_dana_city (store_id,shipping_city,created_at)
- ix_dana_daily (created_at,status,total)
- ix_dana_number (order_number)
- ix_dana_recent (store_id,created_at,total)
- ix_dana_status (store_id,status,created_at)

payments baseline: PRIMARY, fk_payments_order
- ix_dana_refund (status,created_at,order_id,amount)

events baseline: PRIMARY
- ix_dana_product (product_id,event_type,session_id)
- ix_dana_session (session_id,occurred_at,event_type)
- ix_dana_store (store_id,occurred_at,event_type,session_id)
