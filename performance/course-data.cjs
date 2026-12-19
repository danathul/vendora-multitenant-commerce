// Build the read-only course snapshot using only the checked-in team evidence.
const fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8').replace(/\r/g,'').trim();
const files=[
 ['T01-workload-before','T01-workload-after'],
 ['T02-indexes','T02-write-tax'],
 ['T03-cold-shopdb_full-kit','T03-cold-shopdb_full-indexed','T03-sizes-full'],
 ['T04-last-100','T04-anomalies'],
 ['T05-workers','T05-deadlock'],
 ['T06-shopdb_full','T06-sharding'],
 ['T07-pitr','T07-drill-final','T07-crash-test'],
 ['T08-replication'],
 ['T09-local.json','ES-local.json','Kibana-local.json']
].map(group=>group.map(name=>name.endsWith('.json')?name:name+'.txt'));
const evidence=Object.fromEntries(files.flat().map(f=>[f,read('docs/results/'+f)]));
const src=(n,i=0)=>evidence[files[n-1][i]];
const ddl=read('sql/t02_indexes.sql');
const storage=[...src(2).matchAll(/CREATE (?:UNIQUE )?INDEX (\w+)\s+ON (\w+) \(([^)]+)\)\n\s*built in (\d+) s, ([\d,]+) MB/g)].map(([,key,table,cols,seconds,size])=>({key,table,cols,seconds:+seconds,mb:Number(size.replaceAll(',','')),kept:ddl.includes(key)}));
const nums=line=>line.replaceAll(',','').match(/\d+(?:\.\d+)?/g).map(Number);
const stocks=src(4).split('\n').slice(3).filter(Boolean).map(line=>nums(line.split(/\s+(?:yes|NO)\s+/)[1]));
const workers=src(5).split('\n').slice(3).filter(Boolean).map(line=>nums(line.split(/\s{2,}/).slice(-9).join(' ')).slice(-7));
const cold=[0,1].map(i=>src(3,i).split('\n').filter(line=>/^\s+(150|1)\s+/.test(line)).slice(0,2).map(nums));
const shards=src(6,1).split('\n').slice(1,4).map(l=>[...l.matchAll(/([\d.]+)%/g)].map(m=>+m[1]));
const crash=src(7,2).split('\n').filter(l=>/^[012]\s+/.test(l)).map(nums);
const ops=JSON.parse(src(9));
const replay=JSON.parse(read('docs/results/T02-checkout-replay.json'));
const rank=src(1).split('Ten worst')[1].trim().split('\n').slice(-10).map(x=>Number(x.trim().split(/\s+/)[2]));
if(storage.length!==11||storage.filter(x=>x.kept).length!==9||stocks.length!==5||workers[0][1]!==1479||workers[2][0]!==544||cold[0][1][0]!==1||shards[0].length!==4||crash.length!==3||ops.checks.length!==9||rank[0]!==300)throw Error('Review changed evidence format');
fs.writeFileSync(path.join(__dirname,'dashboard/evidence.js'),'const courseData='+JSON.stringify({files,evidence,storage,stocks,workers,cold,shards,crash,ops,rank,medians:replay.medians})+';\n');
console.log(workers,cold,stocks,rank);
