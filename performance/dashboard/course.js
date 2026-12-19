{
 const d=courseData, home=document.createElement('button');
 home.textContent='Course objectives';
 nav.prepend(home);
 const chapters=[
 ['Query processing','Top 10 by total time','Full workload · 8 workers · 120 seconds'],
 ['Index storage','Build time & disk cost','Full-scale index trials · MySQL 8'],
 ['Multi-tenancy','Large and small stores','Shared schema · cold and warm reads'],
 ['Transactions','Last 100 units','8 workers · 320 attempts · recorded outcomes'],
 ['Deadlock replay','Follow two transactions','Checkout and cancel · lock ordering'],
 ['Partitions & shards','Pruning and distribution','Full-scale partition tests · separate sharding experiment'],
 ['Recovery','Backup, PITR & durability','Recovery drill · lab dataset only'],
 ['Replication & HA','Lag and promotion','Isolated primary and replica · optional experiment'],
 ['Operations','Alerts and search logs','Local checks · recorded alert transitions']
 ];
 const icons=['M4 19V9m6 10V4m6 15v-7m5 7H2','M3 6l9-4 9 4-9 4zM3 11l9 4 9-4M3 16l9 5 9-5','M3 9l2-6h14l2 6M5 10v11h14V10M9 21v-7h6v7M3 9h18','M3 7h17l-4-4M21 17H4l4 4','M6 10V7a6 6 0 0 1 12 0v3M4 10h16v11H4zM12 14v3','M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z','M3 4v6h6M4 9a9 9 0 1 1 1 9M12 7v6l4 2','M3 3h13v13H3zM19 8h2v13H8v-2','M2 12h5l3-9 4 18 3-9h5'];
 const code=i=>'T0'+(i+1), num=x=>x.toLocaleString('en-US',{maximumFractionDigits:3});
 const stat=(label,val)=>'<div class="cstat"><small>'+label+'</small><b>'+val+'</b></div>';
 const stats=(...items)=>'<div class="cstats">'+items.join('')+'</div>';
 const meter=(label,v,max,unit='',color='#7254df')=>'<div class="cmeter"><div>'+label+'<b>'+num(v)+' '+unit+'</b></div>'+bar(100*v/max,color)+'</div>';
 const note=t=>'<div class="cnote">'+t+'</div>';
 const btn=(t,k)=>'<button data-key="'+k+'">'+t+'</button>';
 const choices=(names,fn,start=0)=>{
   const slot=$('#options');
   slot.innerHTML=names.map((n,i)=>btn(n,i)).join('');
   [...slot.children].forEach((b,i)=>b.onclick=()=>{
     [...slot.children].forEach(x=>x.setAttribute('aria-pressed',x===b));
     $('#visual').innerHTML=fn(i);
     $('#visual').querySelectorAll('[data-link]').forEach(a=>a.onclick=()=>[...nav.children].find(n=>n.textContent.startsWith(a.dataset.link))?.click());
   });
   slot.children[start].click();
 };
 const link=(target,label)=>'<button data-link="'+target+'">'+label+' ↗</button>';
 const compare=(a,b,u)=>meter('Before',a,Math.max(a,b),u,'#e39a69')+meter('After',b,Math.max(a,b),u);
 const plots=[
 ()=>choices(['Ranked queries','Checkout rewrite'],i=>i?
 stats(stat('Original','12,211 ms'),stat('Month first','369 ms'),stat('Matched events','600'))+compare(...d.medians,'ms')+note('Azure replay · four warm runs per version. Both returned the same event IDs and timestamps.')+link('Azure','Compare execution plans'):
 '<p>Performance Schema · cumulative seconds across executions, including stopped queries.</p>'+d.rank.map((v,k)=>meter((k+1)+' · '+title(plans[k].name),v,d.rank[0],'s')).join('')+link('Azure','Inspect all ten plans')),
 ()=>choices(['Selected','Excluded','All trials'],i=>{
   const list=d.storage.filter(x=>i===2||x.kept===(i===0)).sort((a,b)=>b.mb-a.mb);
   return stats(stat('Measured indexes',list.length),stat('Sum of trial sizes',num(list.reduce((a,x)=>a+x.mb,0))+' MB'))+
   '<p>Expand an index for its columns and build time.</p>'+list.map(x=>'<details><summary>'+x.key+' · '+num(x.mb)+' MB</summary><p>'+x.table+' ('+x.cols+') · '+x.seconds+' s to build · '+(x.kept?'Retained':'Rejected')+'</p></details>'+bar(100*x.mb/2567,x.kept?'#7556db':'#d58a5d')).join('')+
   note('FULLTEXT was also retained. Its build took 3 s. Size was not reported, so it is excluded from the totals.')+link('Write tax','Explore Stage 1 write costs');
 }),
 ()=>choices(['Store 1','Store 150'],i=>{
   const a=d.cold[0][1-i],b=d.cold[1][1-i];
   return stats(stat('Orders',num(a[1])),stat('Cold pages',num(a[3])+' → '+num(b[3])),stat('Warm after',b[4]+' ms'))+'<h3>Cold cache</h3>'+compare(a[2],b[2],'ms')+note('Median of three reads for the latest 20 orders. Store ID scopes this query. The application also checks merchant ownership before access.');
 }),
 ()=>choices(['Unsafe read','Serializable','Lock first','Compare & retry','App update','Isolation levels'],i=>{
   if(i===5)return '<p>Unsafe patterns · results before applying the business rules</p><div class="scrolltable"><table><tr><th>Isolation</th><th>Stock</th><th>Payments</th><th>Total / items</th></tr>'+['Read uncommitted','Read committed','Repeatable read','Serializable'].map((l,k)=>'<tr><td>'+l+'</td><td>'+(k===3?'71*':'72')+'</td><td>'+(k===3?'1*':'2')+'</td><td>10 / '+(k<2?20:10)+'</td></tr>').join('')+'</table></div>'+note('Expected stock 69 and one payment. *One transaction hit 1213 and needed a retry. Guarded updates at Repeatable Read restored both rules.');
   const [orders,left,retries,rate]=d.stocks[i];
   return stats(stat('Orders',orders),stat('Stock left',left),stat('Retries',retries),stat('Attempts / s',rate))+meter('Accepted orders',orders,320)+meter('Inventory limit',100,320,'units','#319b82')+note(i===0?'220 excess orders. Stale writes left 59 units on screen.':i===4?'Stock is decremented only when enough units remain. The application sold exactly 100.':'All 100 units sold. Compare the retries and attempts per second with the other strategies.');
 },4),
 ()=>choices(['Unordered','Retry only','Ordered + retry'],i=>{
   const [ok,dead,,failed,rate,p95]=d.workers[i];
   return '<div class="locks"><b>Checkout · low → high</b><strong>'+(i===2?'⇉':'⇄')+'</strong><b>Cancel · '+(i===2?'low → high':'high → low')+'</b></div>'+
   stats(stat('Deadlocks',num(dead)),stat('Failed',failed),stat('Commits',ok),stat('p95',p95+' ms'))+d.workers.map((a,j)=>meter(['Before','Retry only','Ordered + retry'][j],a[1],1479,'deadlocks',j===i?'#7152d8':'#beb4de')).join('')+
   note('Eight workers for eight seconds · '+rate+' commits/s. '+['Each path can hold the lock the other needs.','Retry recovered some requests, but lock cycles remained.','Both paths acquire the lower product ID first. No deadlock occurred in this run.'][i])+
   '<details><summary>Two-session trace</summary><pre id="trace">'+d.evidence['T05-deadlock.txt'].split('Fixed order:')[i===2?1:0].replaceAll('>','&gt;')+'</pre></details>';
 },2),
 ()=>choices(['Month range','Date function','Hash','Range shards','Directory'],i=>{
   if(i<2)return stats(stat('Partitions scanned',i?'35 / 35':'1 / 35'),stat('Rows read',i?'44,005,337':'2,153,302'))+'<div class="blocks">'+Array.from({length:35},(_,k)=>'<i class="'+(i||!k?'hit':'')+'"></i>').join('')+'</div>'+compare(i?23156:18410,i?60244:3341,'ms')+note(i?'The function prevented pruning. The partitioned query became slower.':'A range on occurred_at let MySQL prune 34 partitions. Blocks show counts only.');
   const v=d.shards[i-2];
   return '<p>Four-way distribution · share of orders</p>'+v.map((x,j)=>meter('Shard '+(j+1),x,100,'%', ['#7454da','#339884','#da8854','#628adf'][j])).join('')+note('Separate two-shard migration · tenant 89 moved 3,034 orders. Revenue, count and checksum matched. Writes paused for 0.2 s for this tenant.');
 }),
 ()=>choices(['Recovery targets','PITR replay','Crash test'],i=>i===0?
 stats(stat('Scheduled backup','02:00 daily'),stat('Binlog copy','Every 5 min'),stat('RTO target','1 hour'))+meter('Indexed lab restore',261,3600,'s')+note('Disk loss RPO target of 5 minutes requires offsite copies. The shared backup is on the same disk. The 261 s restore was on the smaller lab dataset.'):
 i===1?'<ol class="steps"><li>Full backup · 377 MB in 29 s</li><li>Wrong update · 312 product prices set to zero</li><li>Replay binlogs on a second server up to the mistake</li><li>Restore prices while preserving later orders</li></ol>'+stats(stat('Time to repair','142 s'),stat('Later orders lost','0')):d.crash.map(([level,total,lost])=>meter('Flush '+level+' · '+num(total)+' acknowledged',lost,16,'lost',lost?'#d87565':'#369c81')).join('')+note('Flush 1 lost no acknowledged orders. All modes rolled back the 100,000 uncommitted changes. One successful run cannot guarantee durability.')),
 ()=>choices(['Replica lag','Async failover','Semi-sync failover'],i=>i===0?
 stats(stat('Immediate misses','200 / 200'),stat('Median delay','4 ms'),stat('Longest delay','10 ms'))+note('Read from the primary immediately after a purchase. GTID auto-positioning is documented in T08-replication.md. The captured output does not include the executed GTID set.'):
 stats(stat('Acknowledged',i===1?'4,677':'4,989'),stat('Missing','0'),stat('Promotion','2.4 s'))+meter('Recorded throughput',i===1?1169:1247,1247,'orders/s')+note('Isolated failover experiment. No missing acknowledged orders in this run. The marketplace uses one MySQL server.')),
 ()=>choices(['Alert history','Checks','Search & Kibana'],i=>i===0?
 '<ol class="steps">'+[...d.ops.alerts].reverse().map(a=>'<li>'+a.label+' · '+a.previous+' → <b>'+a.state+'</b> · '+a.value+a.unit+'</li>').join('')+'</ol>'+note('Recorded on the local demo. Open Admin → Operations for current readings.'):
 i===1?d.ops.checks.map(c=>'<div class="checkline">'+c.label+'<b>'+c.state+'</b></div>').join(''):
 stats(stat('Search counter','9 → 10'),stat('Indexed products','1,006'),stat('GET /api/products','200 · 76 ms'))+note('Local Elasticsearch and Kibana 8.17.0 · sku42 returned Ceramic mug 42. Discover uses vendora-events* with @timestamp. HTTP logs record paths, not search terms.'))
 ];
 function open(i){
   const [name,subtitle,scope]=chapters[i];
   $('#chapter').innerHTML='<section><div class="flex"><span class="topic">'+code(i)+'</span><h2>'+name+'</h2><button id="next">Next →</button></div><p>'+scope+'</p><div id="options"></div><div id="visual"></div><h4>Source files · docs/results</h4><div id="sources"></div></section>';
   $('#next').onclick=()=>open((i+1)%9);
   [...$('#rail').children].forEach((b,k)=>b.setAttribute('aria-pressed',i===k));
   plots[i]();
   for(const file of d.files[i]){
     const item=document.createElement('details');
     item.innerHTML='<summary>'+file+'</summary><pre></pre>';
     item.querySelector('pre').textContent=d.evidence[file];
     $('#sources').append(item);
   }
 }
 nav.addEventListener('click',e=>{if(e.target!==home)home.classList.remove('active')},true);
 home.onclick=()=>{
   [...nav.children].forEach(x=>x.classList.toggle('active',x===home));
   $('#metrics').innerHTML='';$('#export').hidden=true;
   $('.badge').textContent='●  Saved evidence';
   $('.title small').textContent='Group 3 · Advanced Database Systems';
   $('footer').textContent='Team evidence · Read-only replays · No database connection';
   view.innerHTML='<div class="course"><div class="coursehero"><div><small>DB102 &nbsp; / &nbsp; T01 — T09</small><h2>Course objectives</h2><p>Explore the team’s recorded experiments and inspect the original outputs.</p></div><button id="bundle">↓ Evidence JSON</button></div><div class="coursegrid"><aside id="rail"></aside><div id="chapter"></div></div></div>';
   chapters.forEach(([name,subtitle],i)=>{
     const b=document.createElement('button');
     b.innerHTML='<svg viewBox="0 0 24 24"><path d="'+icons[i]+'"/></svg><div><small>'+code(i)+'</small><br>'+name+'</div>';
     b.title=subtitle;b.onclick=()=>open(i);$('#rail').append(b);
   });
   $('#bundle').onclick=()=>{
     const a=document.createElement('a');
     a.href=URL.createObjectURL(new Blob([JSON.stringify({chapters,...d},null,2)],{type:'application/json'}));
     a.download='Vendora-T01-T09.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
   };
   open(4);
 };
 home.click();
}
