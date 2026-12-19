import sys,json,re,time,statistics,uuid,threading,http.client
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

import datetime
import pymysql
def db(name):
    return pymysql.connect(host='127.0.0.1',port=14328,user='app',password='app',database=name,autocommit=True,read_timeout=40)
def run(c,s):
    c.execute(s)
    return c.fetchall()
def elapsed(t):return round((time.perf_counter()-t)*1000,3)
def reads(out):
    queries=json.loads(Path('performance/local-queries.json').read_text())
    queries['abandoned_checkouts']=' '.join(Path('sql/abandoned_checkouts.sql').read_text().splitlines()[1:]).rstrip(';')
    with db('baseline') as a,db('tuned') as b:
        for name,sql in list(queries.items())+[('Small store 150',queries['recent_orders_store'].replace('store_id = 1 ','store_id = 150 '))]:
            # Resolve ties identically across physical layouts.
            sql=sql.replace('qty DESC LIMIT','qty DESC, p.id LIMIT').replace('refunded DESC LIMIT','refunded DESC, tenant_id LIMIT').replace("'Smi%' LIMIT","'Smi%' ORDER BY id LIMIT")
            row=dict(name=name,sql=sql)
            for label,conn in [('before',a),('after',b)]:
                c=conn.cursor()
                result=run(c,sql)
                if label=='before':base=result
                elif sorted(result,key=str)!=sorted(base,key=str):raise ValueError('Result mismatch '+name)
                times=[]
                for _ in range(3):
                    t=time.perf_counter();run(c,sql);times.append(elapsed(t))
                row[label]=statistics.median(times)
                row[label+'Plan']=run(c,'EXPLAIN ANALYZE '+sql)[0][0]
                row[label+'Trials']=times
            row['rows']=len(result)
            out.append(row)
        c=b.cursor()
        for store in [1,150]:
            count=run(c,f'SELECT COUNT(*) FROM orders WHERE store_id={store}')[0][0]
            next(r for r in out if r['name']==('recent_orders_store' if store==1 else 'Small store 150'))['orders']=count
        for tag,where in [('All dates',''),('September week'," WHERE occurred_at >= '2026-09-06' AND occurred_at < '2026-09-13'")]:
            sql='SELECT COUNT(*) FROM events'+where
            parts=run(c,'EXPLAIN '+sql)[0][3]
            t=time.perf_counter();count=run(c,sql)[0][0]
            out.append(dict(name=tag,sql=sql,parts=parts,count=count,ms=elapsed(t)))
def writes(out):
    tax=json.loads(Path('performance/evidence/tax.json').read_text())
    cases=[('Dana',t,k,v,'') for t in ('events','orders','payments') for k,v in tax[t]['indexes'].items()]
    ddl=Path('sql/t02_indexes.sql').read_text()
    for typ,k,t,cols in re.findall(r'CREATE (UNIQUE |FULLTEXT |)INDEX (\w+)\s+ON (\w+) \(([^)]+)\)',ddl):
        cases.append(('Final',t,k,cols,typ))
    with db('baseline') as conn:
        c=conn.cursor()
        for group,table,key,cols,typ in cases:
            # Disposable regular tables support both FULLTEXT and partitioned events.
            c.execute('USE shopdb')
            for x in ('plain','priced'):
                c.execute(f'DROP TABLE IF EXISTS lab_cost_{x}')
                c.execute(f'CREATE TABLE lab_cost_{x} LIKE baseline.{table}')
            c.execute(f'CREATE {typ}INDEX {key} ON lab_cost_priced ({cols})')
            samples={'plain':[],'priced':[]}
            for i in range(3):
                for x in (['priced','plain'] if i==1 else ['plain','priced']):
                    c.execute('DELETE FROM lab_cost_'+x)
                    t=time.perf_counter()
                    n=c.execute(f'INSERT INTO lab_cost_{x} SELECT * FROM baseline.{table} ORDER BY id LIMIT 1000')
                    samples[x].append(elapsed(t))
            out.append(dict(name=key,group=group,table=table,columns=cols,rows=n,before=statistics.median(samples['plain']),after=statistics.median(samples['priced']),samples=samples))
        c.execute('DROP TABLE lab_cost_plain,lab_cost_priced')
class Client:
    def __init__(self):self.cookie=''
    def request(self,path,body=None,method=None):
        h=http.client.HTTPConnection('127.0.0.1',3047,timeout=20)
        t=time.perf_counter()
        h.request(method or ('POST' if body!=None else 'GET'),'/api/'+path,json.dumps(body) if body!=None else None,{'Content-Type':'application/json','Cookie':self.cookie})
        r=h.getresponse();raw=r.read();ms=elapsed(t)
        self.cookie=r.getheader('set-cookie',self.cookie).split(';')[0]
        h.close()
        if r.status>=300:raise ValueError(path+' HTTP '+str(r.status))
        return json.loads(raw or b'null'),ms
    def login(self,role):self.request('login',dict(email=role+'@vendora.test',password='VendoraDemo2026!'))
def api(out):
    user=Client();user.login('customer')
    merchant=Client();merchant.login('merchant')
    admin=Client();admin.login('admin')
    for client,paths in [(user,['products','products?q=mug','products/1','products?store=1','products?store=150','orders','cart','categories']),(merchant,['merchant','merchant/sales?from=2026-08-14&to=2026-09-12','merchant/sales?from=2025-09-13&to=2026-09-12']),(admin,['admin/stores','admin/ops'])]:
        for path in paths:
            times=[]
            for _ in range(3):
                data,ms=client.request(path)
                if path.startswith('products') and not data:raise ValueError('Empty '+path)
                times.append(ms)
            out.append(dict(name=path,ms=statistics.median(times),samples=times))
    for _ in range(3):
        user.request('cart',dict(productId=1,quantity=1),'PUT')
        payload=dict(address='Local benchmark address',country='PS',requestKey=str(uuid.uuid4()))
        result,ms=user.request('checkout',payload)
        orders=[o for o in user.request('orders')[0] if o['purchaseId']==result['id']]
        if not orders:raise ValueError('Missing order')
        try:
            if user.request('checkout',payload)[0]['id']!=result['id']:raise ValueError('Duplicate')
        finally:
            for o in orders: user.request('orders/'+str(o['id'])+'/cancel',{})
        out.append(dict(name='Checkout · replay verified & cancelled',ms=ms))
    gate=threading.Barrier(8,timeout=15)
    def worker(i):
        client=Client();gate.wait()
        return [client.request('products?store='+str(i+1))[1] for _ in range(3)]
    with ThreadPoolExecutor(8) as pool:
        t=time.perf_counter()
        samples=sum(pool.map(worker,range(8)),[])
        out.append(dict(name='8 concurrent guests · 24 catalog reads',ms=statistics.median(samples),p95=sorted(samples)[22],rps=round(24000/elapsed(t),1),samples=samples))




def connect():return db("shopdb")
def seed(c):
    global info
    c.execute('USE vendora_demo')
    c.execute('''CREATE TABLE IF NOT EXISTS events(
    id INT, occurred_at DATE, store_id INT, session_id INT, event_type VARCHAR(16),
    PRIMARY KEY(id,occurred_at), KEY ix_session(session_id,occurred_at),
    KEY ix_store(store_id,occurred_at), KEY ix_type(event_type,store_id))
    PARTITION BY RANGE COLUMNS(occurred_at) ('''+','.join(
        f"PARTITION m{i:02} VALUES LESS THAN ('2026-{i+1:02}-01')" if i<12 else "PARTITION m12 VALUES LESS THAN (MAXVALUE)" for i in range(1,13))+')')
    c.execute('SELECT COUNT(*) FROM events')
    if c.fetchone()[0]==0:
        c.execute('CREATE TEMPORARY TABLE digits(n INT)')
        c.executemany('INSERT INTO digits VALUES (%s)',[(i,) for i in range(10)])
        digits='(SELECT 0 n UNION ALL '+' UNION ALL '.join('SELECT '+str(i) for i in range(1,10))+')'
        c.execute("""INSERT INTO events SELECT i,DATE_ADD('2026-01-01',INTERVAL MOD(i,365) DAY),
          1+MOD(i*37,200),1+MOD(i,10007),ELT(1+MOD(FLOOR(i/13),3),'view','cart','checkout')
          FROM (SELECT a.n+b.n*10+d.n*100+e.n*1000+f.n*10000 i FROM digits a,"""+
          ','.join(digits+' '+x for x in 'bdef')+') t')
        c.execute('ANALYZE TABLE events')
    c.execute('SELECT COUNT(*),COUNT(DISTINCT store_id),VERSION() FROM events')
    count,stores,version=c.fetchone()
    info=dict(count=count,stores=stores,version=version)
    print(info,flush=True)

QUERIES={
 'session':('session_id=%s','ix_session',10007),
 'store':('store_id=%s','ix_store',200),
 'checkout':("event_type='checkout' AND store_id=%s",'ix_type',200)}
def mini(route,p):
    if route=='info': return info
    with connect() as db:
        c=db.cursor()
        c.execute('USE vendora_demo')
        c.execute('START TRANSACTION READ ONLY')
        if route=='range':
            a,b=[datetime.date.fromisoformat(p[k][0]) for k in ['start','end']]
            if not (a.year==b.year==2026 and a<=b): raise ValueError()
            sql=c.mogrify('SELECT COUNT(*) FROM events WHERE occurred_at BETWEEN %s AND %s',(a,b))
            c.execute('EXPLAIN '+sql)
            parts=c.fetchone()[3].split(',')
            t=time.perf_counter()
            c.execute(sql)
            return dict(parts=parts,count=c.fetchone()[0],sql=sql,ms=(time.perf_counter()-t)*1000)
        where,key,limit=QUERIES[p['query'][0]]
        value=int(p['id'][0])
        if not 1<=value<=limit: raise ValueError()
        def statement(hint):
            return c.mogrify('SELECT COUNT(*) FROM events '+hint+' WHERE '+where,(value,))
        if route=='lookup':
            c.execute(statement(''))
            return dict(matches=c.fetchone()[0])
        queries=[statement('IGNORE INDEX (ix_session,ix_store,ix_type)'),statement('FORCE INDEX ('+key+')')]
        results=[dict(sql=s,times=[]) for s in queries]
        counts=set()
        for turn in range(4):
            for r in (results if turn%2 else reversed(results)):
                t=time.perf_counter()
                c.execute(r['sql'])
                counts.add(c.fetchone()[0])
                if turn:r['times'].append(round((time.perf_counter()-t)*1000,3))
        if len(counts)!=1:raise RuntimeError('Result mismatch')
        for r in results:
            r['ms']=statistics.median(r['times'])
            c.execute('EXPLAIN ANALYZE '+r['sql'])
            r['plan']=c.fetchone()[0]
        return dict(results=results,count=counts.pop(),key=key)
if __name__=='__main__':
    action=sys.argv[1]
    if action=='suite':
        for fn in (reads,api,writes):
            rows=[]
            fn(rows)
            print(json.dumps({fn.__name__:rows}),flush=True)
    elif action=='seed':
        with connect() as conn: seed(conn.cursor())
    else:
        info=dict(count=100000,stores=200,version='8.4')
        if action=='info':
            with connect() as conn:
                count,stores,version=run(conn.cursor(),'SELECT COUNT(*), COUNT(DISTINCT store_id), VERSION() FROM vendora_demo.events')[0]
                info=dict(count=count,stores=stores,version=version)
        print(json.dumps(mini(action,json.loads(sys.argv[2]))))
