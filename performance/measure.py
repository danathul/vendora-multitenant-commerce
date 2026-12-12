"""DB102 lab workload via a local SSH tunnel. Never resets shared counters."""
import sys, random, json, time, statistics, threading, getpass, math
from pathlib import Path
from types import SimpleNamespace
from datetime import datetime
root = Path(__file__).resolve().parent
sys.path[:0] = [str(root/'.deps'), str(root.parent/'db102-kit-review'/'workload')]
import pymysql
import run_workload as kit

# Payments identify the order, which owns the store in the supplied schema.
kit.QUERIES = [(n,w,h,("""SELECT /*+ MAX_EXECUTION_TIME(20000) */ o.store_id,
 COUNT(*) AS n, SUM(p.amount) AS refunded FROM payments p JOIN orders o ON o.id=p.order_id
 WHERE p.status='refunded' AND p.created_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL %s DAY)
 GROUP BY o.store_id ORDER BY refunded DESC LIMIT 20""" if n=='refunds_report' else sql),build)
 for n,w,h,sql,build in kit.QUERIES]

def rank(start, end):
    rows = []
    for key, (sql, *values) in end.items():
        old = start.get(key, [sql]+[0]*len(values))[1:]
        delta = [a-b for a,b in zip(values,old)]
        if min(delta)<0:
            raise RuntimeError('Counters reset during measurement')
        calls, total, examined, sent, tmp, sorts, scans, errors = delta
        if calls and sql.upper().startswith(('SELECT','INSERT','WITH')):
            rows.append(dict(digest=key, query=sql, calls=calls,total_ms=total/1e9,
                avg_ms=total/calls/1e9,examined=examined,sent=sent,
                ratio=examined/sent if sent else None,tmp_tables=tmp,sort_rows=sorts,
                no_index=scans,errors=errors))
    return sorted(rows,key=lambda x:-x['total_ms'])

def main():
    mode = sys.argv[1] if len(sys.argv)>1 else 'list'
    assert mode in ('list','check','before','after')
    if mode=='list':
        print(*[q[0] for q in kit.QUERIES],sep='\n')
        return
    args=SimpleNamespace(host='127.0.0.1',port=13307,user='dana',db='shopdb',
                         password=getpass.getpass('MySQL password: '),seed=1,verbose=True)
    conn=pymysql.connect(host=args.host,port=args.port,user=args.user,password=args.password,
                         database=args.db,autocommit=True,connect_timeout=8)
    cur=conn.cursor()
    def query(sql):
        cur.execute(sql)
        return cur.fetchall()
    def snapshot():
        return {k:list(v) for k,*v in query("""SELECT DIGEST,DIGEST_TEXT,COUNT_STAR,SUM_TIMER_WAIT,
        SUM_ROWS_EXAMINED,SUM_ROWS_SENT,SUM_CREATED_TMP_TABLES,SUM_SORT_ROWS,SUM_NO_INDEX_USED,SUM_ERRORS
        FROM performance_schema.events_statements_summary_by_digest
        WHERE SCHEMA_NAME='shopdb' AND DIGEST IS NOT NULL""")}
    folder=root/'results'/datetime.now().strftime('%Y%m%d-%H%M%S-'+mode)
    folder.mkdir(parents=True)
    def save(name,obj):
        (folder/(name+'.json')).write_text(json.dumps(obj,default=str,indent=2),encoding='utf8')
    env=query('SELECT DATABASE(),VERSION(),@@innodb_buffer_pool_size,@@server_uuid, (SELECT COUNT(*) FROM stores),(SELECT COUNT(*) FROM orders),(SELECT COUNT(*) FROM events)')[0]
    print('Database, version, buffer, server, stores, orders, events:',env)
    save('environment',env)
    save('indexes',query("""SELECT TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX,COLUMN_NAME,IS_VISIBLE FROM information_schema.statistics WHERE TABLE_SCHEMA='shopdb' ORDER BY 1,2,3"""))
    if not snapshot(): raise RuntimeError('No digest telemetry visible')
    if mode=='check': return
    if not (1100000<=env[5]<=1300000 and 8000000<=env[6]<=9500000):
        raise RuntimeError('Unexpected lab scale. Check counts before proceeding.')
    if input('Coordinated 3 x 60s mixed workload including event INSERTs? Type RUN: ')!='RUN': return
    sampler=kit.Sampler(conn,random.Random(1))
    params={n:build(sampler,random.Random(42)) for n,_,_,sql,build in kit.QUERIES if sql.startswith('SELECT')}
    if mode=='after':
        params=json.loads(Path(sys.argv[2]).read_text(encoding='utf8'))
    save('params',params)
    for i in range(3):
        stats=kit.Stats()
        start=snapshot()
        deadline=time.time()+60
        workers=[threading.Thread(target=kit.worker,args=(j,args,sampler,stats,deadline,kit.QUERIES)) for j in range(8)]
        failures=[]
        threading.excepthook=lambda exc: failures.append(str(exc.exc_value))
        for w in workers: w.start()
        for w in workers: w.join()
        end=snapshot()
        ranking=rank(start,end)
        save('round'+str(i+1),dict(top10=ranking[:10],all_digests=ranking,
            client_p95_ms={k:sorted(v)[math.ceil(.95*len(v))-1] for k,v in stats.lat.items() if v},
            errors=stats.err,timeouts=stats.timeouts,failures=failures))
        if failures or not ranking or stats.err: raise RuntimeError('Inspect round errors or instrumentation')
        print('Round complete',i+1,flush=True)
    for name,_,_,sql,_ in kit.QUERIES:
        if not sql.startswith('SELECT'): continue
        samples=[]
        for trial in range(3):
            t=time.perf_counter()
            try:
                cur.execute(sql,params[name])
                count=len(cur.fetchall())
                elapsed=(time.perf_counter()-t)*1000
                cur.execute('EXPLAIN ANALYZE '+sql,params[name])
                samples.append(dict(ms=elapsed,returned=count,plan=cur.fetchall()))
            except pymysql.MySQLError as e:
                cur.execute('EXPLAIN FORMAT=TREE '+sql,params[name])
                samples.append(dict(error=str(e),estimated_plan=cur.fetchall()))
            valid=[x['ms'] for x in samples if 'ms' in x]
            save(name,dict(samples=samples,median_ms=statistics.median(valid) if len(valid)==3 else None))
    conn.close()
if __name__=='__main__': main()
