from measure import *
base=Path(sys.argv[1])
db=pymysql.connect(host='127.0.0.1',port=13307,user='dana',password=getpass.getpass('MySQL password: '),database='dana_lab',autocommit=True)
c=db.cursor()
c.execute('ANALYZE TABLE dana_lab.events,dana_lab.orders,dana_lab.payments')
c.fetchall()
c.execute('SET SESSION information_schema_stats_expiry=0')
c.execute("SELECT TABLE_NAME,DATA_LENGTH,INDEX_LENGTH FROM information_schema.tables WHERE TABLE_SCHEMA='dana_lab'")
audit=json.loads((base/'audit.json').read_text())
audit['sizes']=c.fetchall()
c.execute("SELECT TABLE_NAME,INDEX_NAME,NON_UNIQUE,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.statistics WHERE TABLE_SCHEMA='dana_lab' GROUP BY 1,2,3")
keys=c.fetchall()
audit['keys']=keys
audit['overlaps']=[(t,i,j) for t,i,u,a in keys for t2,j,_,b in keys if t==t2 and u and b.startswith(a+',')]
print(audit['overlaps'],[r for r in audit['sizes'] if r[0]=='events'])
(base/'audit.json').write_text(json.dumps(audit,indent=2))
db.close()
