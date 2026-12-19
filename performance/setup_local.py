from pathlib import Path
import subprocess
def sql(s):
    subprocess.run(['docker','exec','-i','danaisolated-mysql-1','mysql','-uroot','-plocal_test_only','shopdb'],input=s.encode(),check=True)
read=lambda path:Path(path).read_text(encoding='utf8')
if subprocess.check_output(['docker','context','show'],text=True).strip()!='desktop-linux':
    raise SystemExit('Use local Docker Desktop')
if subprocess.check_output(["docker","exec","danaisolated-mysql-1","mysql","-uroot","-plocal_test_only","-N","-e","SHOW TABLES FROM shopdb"]).strip(): raise SystemExit("Expected an empty local shopdb")
sql("CREATE TABLE lab_first_install (id INT);")
sql(read('performance/kit-schema.sql.txt')+'\n'+read('performance/sample.sql.txt'))
sql(read('sql/app_tables.sql'))
sql(read('sql/t06_partition_events.sql').split('-- New months')[0])
for table in 'events orders payments customers products order_items stores'.split():
    sql(f'CREATE TABLE baseline.{table} LIKE {table}; INSERT INTO baseline.{table} SELECT * FROM {table};')
sql("GRANT SELECT,CREATE TEMPORARY TABLES ON baseline.* TO 'app'@'%';")
sql(read('sql/t02_indexes.sql'))

import subprocess
from pathlib import Path
tables='events orders payments customers products order_items stores'.split()
sql='CREATE DATABASE tuned; USE tuned;\n'
for t in tables:sql+=f'CREATE TABLE {t} LIKE baseline.{t}; INSERT INTO {t} SELECT * FROM baseline.{t};\n'
sql+=Path('sql/t02_indexes.sql').read_text(encoding='utf8')+"\nGRANT SELECT ON tuned.* TO 'app'@'%';"
subprocess.run(['docker','exec','-i','danaisolated-mysql-1','mysql','-uroot','-plocal_test_only'],input=sql.encode(),check=True)


subprocess.run(['docker','exec','danaisolated-mysql-1','mysql','-uroot','-plocal_test_only','-e',"CREATE DATABASE vendora_demo; GRANT ALL ON vendora_demo.* TO 'app'@'%';"],check=True)
