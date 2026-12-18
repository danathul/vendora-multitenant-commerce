from measure import *
import re
base=Path(sys.argv[1])
params=json.loads((base/'params.json').read_text())
db=pymysql.connect(host='127.0.0.1',port=13307,user='dana',password=getpass.getpass('MySQL password: '),database='dana_lab',autocommit=True)
c=db.cursor()
out=base/'lab.json'
data=json.loads(out.read_text()) if out.exists() else {}
def save(key,val):
    data[key]=val
    out.write_text(json.dumps(data,indent=2,default=str))
    print(key,flush=True)
def run(sql,args=None):
    c.execute(sql,args)
    return c.fetchall()
def timed(sql,args=None):
    t=time.perf_counter()
    result=run(sql,args)
    return [round(1000*(time.perf_counter()-t),3),result]
def test(name):
    sql=next(q[3] for q in kit.QUERIES if q[0]==name)
    times=[]
    for _ in range(3):
        ms,rows=timed(sql,params[name])
        times.append(ms)
    return dict(times=times,median=statistics.median(times),returned=len(rows),plan=run('EXPLAIN ANALYZE '+sql,params[name]))
for table in ['orders','payments','products','order_items','events','customers','stores']:
    if table in data: continue
    run('CREATE TABLE '+table+' LIKE shopdb.'+table)
    save(table,timed('INSERT INTO '+table+' SELECT * FROM shopdb.'+table+' ORDER BY id')[0])
    run('ANALYZE TABLE '+table)
choices=[
 ('orders','number','order_number',['order_by_number']),
 ('events','session','session_id,occurred_at,event_type',['events_for_session']),
 ('events','store','store_id,occurred_at,event_type,session_id',['events_by_type_store','abandoned_checkouts']),
 ('events','product','product_id,event_type,session_id',['product_view_funnel']),
 ('payments','refund','status,created_at,order_id,amount',['refunds_report']),
 ('orders','recent','store_id,created_at,total',['recent_orders_store','store_dashboard_kpis','top_products_store']),
 ('orders','status','store_id,status,created_at',['store_orders_by_status']),
 ('orders','city','store_id,shipping_city,created_at',['order_search_by_city']),
 ('orders','daily','created_at,status,total',['daily_revenue_platform'])]
for table,key,cols,names in choices:
    idx='ix_dana_'+key
    if idx not in data:
        save(idx,timed('CREATE INDEX '+idx+' ON '+table+' ('+cols+')')[0])
    for name in names:
        if name not in data: save(name,test(name))
if 'invisible' not in data:
    run('ALTER TABLE orders ALTER INDEX ix_dana_number INVISIBLE')
    try: save('invisible',test('order_by_number'))
    finally: run('ALTER TABLE orders ALTER INDEX ix_dana_number VISIBLE')
for n in range(3):
    for i in ([0,1,2,3] if n%2==0 else [3,2,1,0]):
        run('CREATE TEMPORARY TABLE cost LIKE shopdb.events')
        for _,key,cols,_ in choices[1:1+i]:
            run('ALTER TABLE cost ADD INDEX ix_'+key+' ('+cols+')')
        save('write_%s_%s'%(n,i),timed('INSERT INTO cost SELECT * FROM events ORDER BY id LIMIT 50000')[0])
        run('DROP TEMPORARY TABLE cost')
if 'partitioned' not in data:
    run('CREATE TABLE events_dates (id BIGINT UNSIGNED,store_id INT UNSIGNED,occurred_at DATETIME(3),event_type VARCHAR(32),PRIMARY KEY(id,occurred_at)) ENGINE=InnoDB')
    run('CREATE TABLE events_month LIKE events_dates')
    run("""ALTER TABLE events_month PARTITION BY RANGE COLUMNS(occurred_at) (
    PARTITION old_rows VALUES LESS THAN ('2026-07-01'), PARTITION july VALUES LESS THAN ('2026-08-01'),
    PARTITION august VALUES LESS THAN ('2026-09-01'), PARTITION september VALUES LESS THAN ('2026-10-01'),
    PARTITION rest VALUES LESS THAN (MAXVALUE))""")
    run('INSERT INTO events_dates SELECT id,store_id,occurred_at,event_type FROM events ORDER BY id')
    run('INSERT INTO events_month SELECT * FROM events_dates')
    save('partitioned',run('SELECT (SELECT COUNT(*) FROM events_dates),(SELECT COUNT(*) FROM events_month)'))
for table in ['events_dates','events_month']:
    sql='SELECT event_type,COUNT(*) FROM '+table+' WHERE store_id=1'
    week=sql+" AND occurred_at >= '2026-09-06' AND occurred_at < '2026-09-13' GROUP BY event_type ORDER BY event_type"
    save(table,dict(all_parts=run('EXPLAIN '+sql+' GROUP BY event_type')[0][3],week_parts=run('EXPLAIN '+week)[0][3],samples=[timed(week) for _ in range(3)],plan=run('EXPLAIN ANALYZE '+week)))
assert data['events_dates']['samples'][0][1]==data['events_month']['samples'][0][1]
db.close()
