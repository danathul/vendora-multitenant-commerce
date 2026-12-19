const {queries,indexes,trials}=snapshot;
const $=s=>document.querySelector(s), view=$('#view');
const title=s=>s[0].toUpperCase()+s.slice(1).replaceAll('_',' ');
const pct=q=>100*(1-q.a/q.b);
const bar=(v,color='#8062e9')=>`<div class="track"><i style="width:${v}%;background:${color}"></i></div>`;
const tile=(s,v)=>`<div class="tile">${s}<b>${v}</b></div>`;
const pair=(a,b)=>`<div class="pair">${a+b}</div>`;
const select=(items,id)=>`<select aria-label="${id}" id="${id}">${items.map(x=>'<option>'+x+'</option>').join('')}</select>`;
const nav=$('nav');
nav.append(document.createElement('button'));
nav.lastChild.textContent='Full scale · 50M';
const tabs=[...nav.children];
function show(n){
 tabs.forEach((b,i)=>b.classList.toggle('active',i===n));
 const full=n===4;
 $('.title small').textContent=full?'Stage 2   /   shopdb_full   /   Team replay · WSL2':'Stage 1   /   Dana · shopdb   /   12 Dec 2026';
 $('footer').textContent=full?'Team snapshot · docs/T01-T02-tuning-report.md · docs/results/T03-sizes-full.txt':'Dana · MySQL 8.0.46 · Tuning.md + tax.json · Recorded locally for offline review';
 $('#export').hidden=full;
 $('#metrics').innerHTML=[['Stores','200','#eee9ff','#9778eb'],['Orders',full?'6,000,000':'1,200,006','#def6ee','#42bb98'],['Events',full?'43,999,992':'8,800,035','#ffeade','#f19869'],['Timeouts',full?'33 → 0':'9 → 0','#e4eeff','#668de6']].map(([s,v,b,c],i)=>`<article style="--bg:${b}">${s}<b>${v}</b><svg aria-hidden="true" viewBox="0 0 120 74" fill="none" stroke="${c}">${Array.from({length:13},(_,j)=>`<path d="M0 90 Q45 ${80-j*5} 70 ${60-j*2} T128 ${10+j*5}"/>`).join('')}</svg></article>`).join('');
 [reads,explore,writes,partitions,large][n]();
}
tabs.forEach((b,i)=>b.onclick=()=>show(i));
function reads(){
 view.innerHTML=`<div class="grid"><section><div class="flex"><h2>Top 10 queries</h2>${select(['Total time','Biggest gain','Slowest after'],'Sort')}</div><p>Bars show the drop in median read time. Select a query.</p><div id="list"></div></section><section id="detail"></section></div>`;
 function draw(){
 const list=[...queries].sort((a,b)=>[b.total-a.total,pct(b)-pct(a),b.a-a.a][$('#Sort').selectedIndex]);
 $('#list').innerHTML=list.map(q=>`<button class="row">${title(q.id)}${bar(pct(q))}<b>${pct(q).toFixed(1)}%</b></button>`).join('');
 const buttons=[...$('#list').children];
 buttons.forEach((el,i)=>el.onclick=()=>{
 const q=list[i]; buttons.forEach(b=>b.classList.toggle('selected',b===el));
 $('#detail').innerHTML=`<div class="flex"><h2>${title(q.id)}</h2><b class="gain">${(q.b/q.a).toFixed(1)}× faster</b></div>
 <p>Median client latency · 3 fixed-parameter reads</p>
 Before · ${q.b.toFixed(2)} ms ${bar(100,'#f1aa87')}<br>
 After · ${q.a.toFixed(2)} ms ${bar(q.a/q.b*100)}
 <p>Baseline on shopdb, then indexed copies in dana_lab. Cache, network and table layout can affect timings.</p>
 ${pair(tile('Baseline total',q.total+' s'),tile('Rows examined',Number(q.examined).toLocaleString('en-US')))}
 <small>Mixed workload · ${q.calls} calls across three 60 s windows</small>
 <hr style="border:1px solid #efecf7;margin:20px 0">
 <div class="flex"><h2>EXPLAIN ANALYZE</h2>${select(['After','Before'],'Plan')}</div>
 <pre></pre><small>Separate instrumented execution · long literals masked</small>`;
 const plan=$('#Plan');
 plan.onchange=()=> $('pre').textContent=q.plans[1-plan.selectedIndex];
 plan.onchange();
 });
 buttons[0].click();
 }
 $('#Sort').onchange=draw;draw();
}
function explore(){
 view.innerHTML='<section><h2>Index explorer</h2><p>9 experimental indexes · Expand to see column order and measured plans.</p>'+indexes.map(x=>{
 const matches=queries.filter(q=>q.plans[1].includes(x.key)).map(q=>title(q.id));
 return `<details><summary>${x.table} &nbsp; / &nbsp; ${x.key}</summary><pre>CREATE INDEX ${x.key} ON ${x.table} (${x.cols});</pre>Referenced in Top 10 after plans · ${matches.join(', ')||'None'}${x.key.endsWith('number')?pair(tile('Invisible','405.23 ms'),tile('Visible','72.78 ms')):''}</details>`;
 }).join('')+'</section>';
}
function writes(){
 view.innerHTML=`<section><div class="flex"><h2>Write tax</h2>${select(['events','orders','payments'],'Table')}</div><p>50,000 inserted rows per trial · Each candidate compared with the same table’s original indexes. Combined includes all candidates for that table.</p><div id="cost"></div></section>`;
 const menu=$('#Table');
 menu.onchange=()=>{
 const group=trials.filter(t=>t.table===menu.value);
 const data=[...new Set(group.map(t=>t.key))].map(key=>{
 const times=group.filter(t=>t.key===key).map(t=>t.ms);
 return {key,times,m:[...times].sort((a,b)=>a-b)[1]};
 }).sort((a,b)=>a.m-b.m);
 const base=data.find(d=>d.key==='baseline').m;
 $('#cost').innerHTML=data.map(d=>`<details><summary>${d.key} · ${d.m.toFixed(2)} ms &nbsp; <span>${d.key==='baseline'?'Median baseline':'+'+(100*(d.m/base-1)).toFixed(1)+'%'}</span></summary>Trials (ms) · ${d.times.join(' / ')}</details>${bar(100*d.m/data.at(-1).m)}`).join('');
 };
 menu.onchange();
}
function partitions(){
 view.innerHTML=`<section><div class="flex"><h2>Partition pruning</h2>${select(['6–12 Sep 2026','No date filter'],'Range')}</div><p>events_month · Partitions selected by MySQL appear in purple.</p><div id="parts"></div></section>`;
 const menu=$('#Range');
 menu.onchange=()=>{
 const all=menu.selectedIndex;
 $('#parts').innerHTML='<div class="flex">'+['old_rows','july','august','september','rest'].map((p,i)=>`<div class="tile" style="flex:1;${all||i===3?'background:#5b3fd1;color:white':'background:#eee;color:#626071'}">${p}</div>`).join('')+'</div><h3>'+(all?5:1)+' / 5 partitions</h3>'+(all?'<p>All partitions are eligible. No unbounded timing recorded.</p>':'<pre>WHERE occurred_at &gt;= \'2026-09-06\' AND occurred_at &lt; \'2026-09-13\'</pre>'+pair(tile('Unpartitioned','1,847.97 ms'),tile('Monthly partitions','120.50 ms'))+'Same grouped result on matching projections.');
 };
 menu.onchange();
}
function large(){
 view.innerHTML=`<section><h2>Team benchmark · shopdb_full</h2><p>49,999,992 orders and events combined · 8 threads · 120 seconds · MySQL 8.0.46 on WSL2</p>
 ${pair(tile('Before · statements/s','4'),tile('After · statements/s','817'))}
 ${pair(tile('20 s timeouts','33 of 550'),tile('20 s timeouts','0 of 102,160'))}
 <p>Stage 2 used a different machine and the final index set. Compare results within each stage. The first four tabs show Dana’s Stage 1 experiments.</p></section>`;
}
$('#export').onclick=()=>{
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob([['query,before_ms,after_ms,reduction_percent',...queries.map(q=>[q.id,q.b,q.a,pct(q).toFixed(1)].join(','))].join('\n')],{type:'text/csv'}));
 a.download='shopdb-stage1-reads.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
show(0);
