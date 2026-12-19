{
 const team=document.createElement('button');
 team.textContent='Team benchmark';
 nav.prepend(team);
 let poll,mode='reads',last;
 const safe=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const ms=x=>x.toFixed(2)+' ms';
 nav.addEventListener('click',e=>{
   if(e.target!==team){clearTimeout(poll);team.classList.remove('active')}
 },true);
 function row(r){
   const label=safe((r.group?r.group+' · ':'')+r.name.replaceAll('_',' '));
   let detail='',value='';
   if(r.before!=null){
     const diff=(r.after/r.before-1)*100;
     const max=Math.max(r.before,r.after);
     value=(diff>0?'+':'')+diff.toFixed(1)+'%';
     detail=(r.sql?'<pre>'+safe(r.sql)+'</pre>':safe(r.table+' ('+r.columns+') · '+r.rows+' inserted rows'))+
       (r.orders?' · '+r.orders+' orders in this store':'')+
       '<p>Before · '+ms(r.before)+'</p>'+bar(100*r.before/max,'#f1aa87')+
       '<p>After · '+ms(r.after)+'</p>'+bar(100*r.after/max)+
       (r.sql?'<p>Same result · '+r.rows+' rows</p>'+['before','after'].map(k=>'<h4>'+title(k)+' · EXPLAIN ANALYZE</h4><pre>'+safe(r[k+'Plan'])+'</pre>').join(''):'<p>Baseline trials · '+r.samples.plain.join(' / ')+' ms<br>Indexed trials · '+r.samples.priced.join(' / ')+' ms</p>');
     value=ms(r.before)+' → '+ms(r.after)+' · '+value;
   }else{
     value=ms(r.ms);
     detail=r.parts?'<pre>'+safe(r.sql)+'</pre>'+r.count+' events · '+r.parts.split(',').length+' partitions<pre>'+safe(r.parts)+'</pre>':
       (r.p95?'p95 '+ms(r.p95)+' · '+r.rps+' requests/s<br>':'')+(r.samples?'Samples (ms) · '+r.samples.join(' / '):'One checkout request · local order cancelled after verification');
   }
   return '<details><summary>'+label+'<span style="float:right">'+value+'</span></summary><div style="clear:both;padding-top:10px">'+detail+'</div></details>';
 }
 function draw(){
   const list=last[mode]||[];
   $('#group').innerHTML=['reads','api','writes'].map((m,i)=>'<button class="'+(mode===m?'active':'')+'">'+['Query plans','API & checkout','Write tax'][i]+' · '+(last[m]||[]).length+'</button>').join('');
   [...$('#group').children].forEach((b,i)=>b.onclick=()=>{mode=['reads','api','writes'][i];draw()});
   $('#method').textContent={
    reads:'15 team queries + a small store comparison, then 2 partition checks. Median of 3 warm reads on matching frozen tables. Both copies use the team partition layout. Negative changes mean lower latency.',
    api:'Local Vendora API on port 3039. Median of 3 requests except individual checkouts and 24 concurrent catalog reads. HTTP time excludes page rendering.',
    writes:'One index per trial on scratch copies. Median of 3 inserts of 1,000 rows, compared with the same table without that extra index. Positive changes mean slower inserts.'
   }[mode];
   $('#rows').innerHTML=list.map(row).join('')||'<p>Waiting for measurements…</p>';
 }
 async function refresh(){
   try{
     const r=await fetch('./status');
     if(!r.ok)throw Error();
     last=await r.json();
     if(!team.classList.contains('active'))return;
     $('#startSuite').disabled=last.running||!last.enabled;
     $('#saveSuite').disabled=last.running||!last.started;
     const count=['reads','api','writes'].reduce((n,m)=>n+(last[m]?.length||0),0);
     $('#phase').textContent=(last.running?'Running · '+last.phase:!last.started?'Ready':last.errors.length?'Partial run':'Completed')+' · '+count+' / 54 · '+(last.started||'');
     $('#progress').innerHTML=bar(100*count/54);
     $('#warning').textContent=(last.enabled ? last.errors||[] : ['Saved results · Live runs require the isolated local environment']).join(' / ');
     const open=[...document.querySelectorAll('#rows details')].map(d=>d.open);
     draw();
     document.querySelectorAll('#rows details').forEach((d,i)=>d.open=!!open[i]);
     if(last.running)poll=setTimeout(refresh,1600);
   }catch{if($('#phase'))$('#phase').textContent='Local runner unavailable. Restart Team Lab.'}
 }
 team.onclick=()=>{
   clearTimeout(poll);[...nav.children].forEach(b=>b.classList.toggle('active',b===team));
   $('#export').hidden=true;
   $('.badge').textContent='●  Local sandbox';
   $('.title small').textContent='Vendora · MySQL 8.4 / Redis / Elasticsearch · synthetic sample';
   $('#metrics').innerHTML=[['Stores','200'],['Seed orders','18,000'],['Seed events','100,000'],['Index trials','9 + 10']].map(([k,v],i)=>'<article style="--bg:'+['#eee9ff','#def6ee','#ffeade','#e4eeff'][i]+'">'+k+'<b>'+v+'</b></article>').join('');
   view.innerHTML=`<section><div class="flex"><h2>Full benchmark</h2><button id="startSuite" class="active" disabled>▶ Run full benchmark</button><button id="saveSuite" disabled>↓ Export report</button></div>
   <p>Runs reads, three local purchases with cancellation, eight concurrent guests and index trials. Cancelled orders remain in the local history. Allow a few minutes.</p>
   <b id="phase">Checking local runner…</b><p id="progress"></p><p id="warning" role="alert"></p>
   <div id="group" class="flex"></div><p id="method"></p><div id="rows"></div></section>`;
   $('footer').textContent='Local tests only · Mini lab uses a separate demo · Full scale shows saved team evidence';
   $('#startSuite').onclick=async e=>{
     e.target.disabled=true;
     try{const r=await fetch('./run',{method:'POST',headers:{'X-Lab':'team'}});if(!r.ok&&r.status!==409)throw Error();await refresh()}
     catch{if($('#phase'))$('#phase').textContent='Run failed to start. Reopen this tab.'}
   };
   $('#saveSuite').onclick=()=>{
     const a=document.createElement('a');
     a.href=URL.createObjectURL(new Blob([JSON.stringify(last,null,2)],{type:'application/json'}));
     a.download='Vendora-Team-Lab-'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
   };
   refresh();
 };
 team.click();
}



{
 const shared=document.createElement('button');
 const comparison=azurePair;
 shared.textContent='Azure · 10 plans';
 nav.prepend(shared);
 const rows=r=>r.plan.split('\n').flatMap(line=>{
   const hit=line.match(/actual time=([\de+.-]+?)\.\.([\de+.-]+) rows=(\S+) loops=(\d+)/);
   if(!hit)return [];
   return [{label:line.split('  (cost=')[0].split('  (actual')[0].trim().slice(3,65),estimate:line.match(/cost=\S+ rows=([^)]+)/)?.[1]||'—',actual:hit[3],loops:hit[4],end:Number(hit[2])}];
 });
 const escape=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 nav.addEventListener('click',e=>{if(e.target!==shared)shared.classList.remove('active')},true);
 shared.onclick=()=>{
   [...nav.children].forEach(b=>b.classList.toggle('active',b===shared));
   $('.badge').textContent='●  Saved Azure run';
   $('.title small').textContent='shopdb_full · MySQL 8.0.46 · '+plans[0].utc.slice(0,10)+' UTC · Read only';
   $('#metrics').innerHTML='';$('#export').hidden=true;
   $('footer').textContent='T01–T02 · Team reference from docs/results/T02-plans.txt · No connection to Azure';
   view.innerHTML='<section><div class="flex"><h2>EXPLAIN ANALYZE · Top 10</h2><button id="downloadPlans">↓ Export all plans</button></div><p>One run per query with existing indexes. Times show the final row at the root operator, not end-to-end latency. Reference timings come from a different machine and method.</p><div class="tile">Abandoned checkouts took 37.1 s. The inner session index lookup ran 9,424 times. A single run cannot establish the cause of the timing difference.</div><div id="choose" class="flex"></div></section><section id="compare" style="margin-top:16px"></section>';
   $('#downloadPlans').onclick=()=>{
     const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(plans,null,2)],{type:'application/json'}));a.download='shopdb_full-analyze.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
   };
   plans.forEach((p,i)=>{
     const b=document.createElement('button');$('#choose').append(b);
     const data=rows(p);
     b.textContent=title(p.name)+' · '+data[0].end+' ms';
     b.onclick=()=>{
       [...$('#choose').children].forEach(x=>x.classList.toggle('active',x===b));
       $('#compare').innerHTML='<h2>'+title(p.name)+'</h2><p>'+p.utc+' UTC · Rows are per loop. A dash means no estimate was printed.</p><div style="overflow:auto"><table style="width:100%;text-align:left"><tr><th>Operator</th><th>Estimated</th><th>Actual</th><th>Loops</th><th>Last row (ms)</th></tr>'+data.map(d=>'<tr>'+Object.values(d).map(x=>'<td style="padding:8px;border-bottom:1px solid #eee">'+escape(x)+'</td>').join('')+'</tr>').join('')+'</table></div><h4>Azure · measured plan</h4><pre>'+escape('EXPLAIN ANALYZE '+p.sql+';\n\n'+p.plan)+'</pre><details open><summary>Team reference · WSL2 · EXPLAIN FORMAT=TREE</summary><pre>'+escape(p.reference)+'</pre></details>';
     };
     if(i===4){
       const [before,after]=comparison.medians;
       const delta=100*(after/before-1);
       const label=delta===0?'Same median':Math.abs(delta).toFixed(2)+'% '+(delta<0?'lower':'higher')+' median time';
       const box=document.createElement('section');
       box.style.marginBottom='16px';
       box.innerHTML='<div class="flex"><h2>Abandoned checkouts · Azure replay</h2><button>↓ Export comparison</button></div><p>'+comparison.source[2]+' UTC · Same '+comparison.matchingEvents+' event IDs and timestamps · 4 timed runs each after warm-up</p>'+
       pair(...['Original','Month first'].map((name,k)=>tile(name,comparison.medians[k]+' ms')+bar(comparison.medians[k]/Math.max(before,after)*100,k?'#8062e9':'#ef9d75')+
       '<p>'+comparison.runs.filter(r=>r.query===k).map(r=>r.ms).join(' / ')+' ms</p>'))+
       '<b>'+label+'</b><p>EXPLAIN ANALYZE root time. Both queries used the same indexes. The rewrite checks September onward first, then earlier history. The previous 37.1 s run below is separate.</p>'+
       comparison.sql.map((sql,k)=>'<details><summary>'+['Original','Month first'][k]+' · SQL and plans</summary><pre>'+escape(sql)+'</pre>'+comparison.runs.filter(r=>r.query===k).map(r=>'<pre>'+escape(r.plan)+'</pre>').join('')+'</details>').join('');
       box.querySelector('button').onclick=()=>{
         const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(comparison,null,2)],{type:'application/json'}));a.download='azure-pair.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
       };
       view.prepend(box);
       b.click();
     }
   });
 };
 shared.click();
}
