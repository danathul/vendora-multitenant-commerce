from measure import *
from time import perf_counter
from datetime import timezone
folder=Path(sys.argv[1])
audit=json.loads((folder/'audit.json').read_text())
db=pymysql.connect(host='127.0.0.1',port=13307,user='dana',password=getpass.getpass('MySQL password: '),database='dana_lab',autocommit=True)
c=db.cursor()
def run(sql):
    c.execute(sql)
    return c.fetchall()
assert run('SELECT DATABASE()')[0][0]=='dana_lab'
if (folder/'environment.json').exists():
    assert run('SELECT @@server_uuid')[0][0]==json.loads((folder/'environment.json').read_text())[3]
data={'at':datetime.now(timezone.utc).isoformat(),'trials':[]}
def checkpoint():
    tmp=folder/'tax.tmp'
    tmp.write_text(json.dumps(data,indent=2))
    tmp.replace(folder/'tax.json')
for t in ['orders','payments','events']:
    indexes={i:cols for table,i,u,cols in audit['keys'] if table==t and i.startswith('ix_dana_')}
    run(f'CREATE TEMPORARY TABLE wt_source LIKE shopdb.{t}')
    run(f'INSERT INTO wt_source SELECT * FROM dana_lab.{t} ORDER BY id LIMIT 50000')
    source=run('SELECT COUNT(*),MIN(id),MAX(id),SUM(id) FROM wt_source')[0]
    assert source[0]==50000
    run('SELECT COUNT(*) FROM wt_source FORCE INDEX(PRIMARY)')
    data[t]=dict(source=list(map(int,source)),indexes=indexes,baseline=sorted(set(x[2] for x in run('SHOW INDEX FROM wt_source'))))
    for j in range(3):
        cases=['baseline',*indexes]
        if len(indexes)>1: cases.append('combined')
        random.Random(102+j).shuffle(cases)
        for key in cases:
            run('CREATE TEMPORARY TABLE wt_target LIKE wt_source')
            for i,cols in indexes.items():
                if key in (i,'combined'):run(f'ALTER TABLE wt_target ADD INDEX {i} ({cols})')
            actual=set(x[2] for x in run('SHOW INDEX FROM wt_target'))
            expected=set(data[t]['baseline']) | (set(indexes) if key=='combined' else set() if key=='baseline' else {key})
            if 'fk_orders_store' in expected-actual and t=='orders':
                run('ALTER TABLE wt_target ADD INDEX fk_orders_store (store_id)')
                actual=set(x[2] for x in run('SHOW INDEX FROM wt_target'))
            assert actual==expected,(actual,expected)
            start=perf_counter()
            c.execute('INSERT INTO wt_target SELECT * FROM wt_source ORDER BY id')
            ms=round((perf_counter()-start)*1000,3)
            assert c.rowcount==50000 and run('SELECT COUNT(*),MIN(id),MAX(id),SUM(id) FROM wt_target')[0]==source
            data['trials'].append(dict(table=t,trial=j+1,key=key,ms=ms,rows=50000))
            checkpoint()
            print(t,j+1,key,ms,flush=True)
            run('DROP TEMPORARY TABLE wt_target')
    run('DROP TEMPORARY TABLE wt_source')
db.close()
