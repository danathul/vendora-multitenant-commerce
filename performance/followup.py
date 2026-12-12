from measure import *
base=Path(sys.argv[1])
args=SimpleNamespace(host='127.0.0.1',port=13307,user='dana',db='dana_lab',password=getpass.getpass('MySQL password: '),seed=1,verbose=True)
db=pymysql.connect(host=args.host,port=args.port,user=args.user,password=args.password,database=args.db,autocommit=True)
c=db.cursor()
def get(sql):
    c.execute(sql)
    return c.fetchall()
def save(k,x):
    (base/(k+'.json')).write_text(json.dumps(x,indent=2,default=str))
    print(k,flush=True)
def usage():
    return {t+'.'+i:n for t,i,n in get("SELECT OBJECT_NAME,INDEX_NAME,COUNT_READ FROM performance_schema.table_io_waits_summary_by_index_usage WHERE OBJECT_SCHEMA='dana_lab' AND INDEX_NAME IS NOT NULL")}
def snapshot():
    return {k:list(v) for k,*v in get("""SELECT DIGEST,DIGEST_TEXT,COUNT_STAR,SUM_TIMER_WAIT,
    SUM_ROWS_EXAMINED,SUM_ROWS_SENT,SUM_CREATED_TMP_TABLES,SUM_SORT_ROWS,SUM_NO_INDEX_USED,SUM_ERRORS
    FROM performance_schema.events_statements_summary_by_digest WHERE SCHEMA_NAME='dana_lab' AND DIGEST IS NOT NULL""")}
sampler=kit.Sampler(db,random.Random(1))
before=usage()
for i in range(3):
    stats=kit.Stats()
    start=snapshot()
    deadline=time.time()+60
    workers=[threading.Thread(target=kit.worker,args=(j,args,sampler,stats,deadline,kit.QUERIES)) for j in range(8)]
    failures=[]
    threading.excepthook=lambda exc:failures.append(str(exc.exc_value))
    for w in workers:w.start()
    for w in workers:w.join()
    rows=rank(start,snapshot())
    save('after'+str(i+1),dict(all_digests=rows,errors=stats.err,timeouts=stats.timeouts,failures=failures,
        client_p95_ms={k:sorted(v)[math.ceil(len(v)*.95)-1] for k,v in stats.lat.items() if v}))
    if failures or stats.err or not rows:raise RuntimeError('Review workload')
after=usage()
save('audit',dict(reads={k:v-before.get(k,0) for k,v in after.items()},
    unused=get("SELECT * FROM sys.schema_unused_indexes WHERE object_schema='dana_lab'"),
    overlaps=get(Path('experiments.sql').read_text().split('WITH keys_by_name')[1].split(';')[0].replace('shopdb','dana_lab').join(['WITH keys_by_name',''])),
    sizes=get("SELECT TABLE_NAME,DATA_LENGTH,INDEX_LENGTH FROM information_schema.tables WHERE TABLE_SCHEMA='dana_lab'"),
    original=get("SELECT TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX,COLUMN_NAME,IS_VISIBLE FROM information_schema.statistics WHERE TABLE_SCHEMA='shopdb' ORDER BY 1,2,3")))
db.close()
