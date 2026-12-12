from pathlib import Path
from statistics import median
import json,sys
p=Path(sys.argv[1])
d=json.loads((p/'tax.json').read_text())
assert len(d['trials'])==42
rows=['## Individual index write tax','',
'Each trial inserts the same 50,000 rows into an empty InnoDB temporary table in dana_lab. Three shuffled rounds per table. Each isolated variant retains the original shopdb indexes and adds only one candidate. The combined variant retains every original index plus all candidates. Each insert is checked for row count, ID range and sum. Index creation and checks are outside timing.','',
'Elapsed ms include SSH and client overhead. Tax = 100 × (variant median / baseline median − 1). These are bulk INSERT results on temporary tables without FK enforcement. They do not estimate production redo, single-row commits, updates or deletes. The earlier cumulative events test used a different source and trial order. Do not mix the two baselines.','',
'|Table|Added index|Trial 1 ms|Trial 2 ms|Trial 3 ms|Median ms|Tax|','|---|---|---:|---:|---:|---:|---:|']
for t in ['orders','payments','events']:
 for k in ['baseline',*d[t]['indexes']]+(['combined'] if t!='payments' else []):
    samples=[x['ms'] for x in d['trials'] if x['table']==t and x['key']==k]
    assert len(samples)==3
    m=median(samples)
    if k=='baseline':b=m
    rows.append(f'|{t}|{k}|'+''.join(f'{x:.2f}|' for x in samples)+f'{m:.2f}|{100*(m/b-1):+.1f}%|')
for t in ['orders','payments','events']:
 rows+=['',t+' baseline: '+', '.join(d[t]['baseline'])]
 for k,v in d[t]['indexes'].items():rows.append('- '+k+' ('+v+')')
f=p/'Tuning.md'
s=f.read_text(encoding='utf8').split('## Individual index write tax')[0].replace('Write tax measured for three cumulative event indexes only. No isolated write estimate for orders or payments.','Individual INSERT measurements for all nine candidates follow.')
f.write_text(s.rstrip()+'\n\n'+'\n'.join(rows)+'\n',encoding='utf8')
print('\n'.join(rows[8:22]))
