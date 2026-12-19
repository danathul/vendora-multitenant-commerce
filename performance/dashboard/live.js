{
 const live=document.createElement('button');
 live.textContent='Mini lab';
 fetch('./status').then(r=>r.json()).then(s=>{live.hidden=!s.enabled}).catch(()=>live.hidden=true);
 nav.prepend(live);
 const history=[];
 let threshold=10;
 const ms=x=>Number(x).toFixed(3)+' ms';
 const modes=['session','store','checkout'];
 const badge=$('.badge');
 for(const [i,t] of tabs.entries())t.onclick=()=>{
   live.classList.remove('active');badge.textContent='●  Saved snapshot';show(i);
 };
 async function call(route,params={}){
   const start=performance.now();
   const response=await fetch('./'+route+'?'+new URLSearchParams(params));
   if(!response.ok)throw Error(response.status===400?'Check the ID or date range.':'Local MySQL unavailable.');
   const result=await response.json();
   const elapsed=performance.now()-start;
   history.unshift({at:new Date().toISOString(),route,params,result,elapsed});
   monitor();
   return result;
 }
 function monitor(){
   if(!$('#traffic'))return;
   const recent=history.slice(0,20);
   const slow=history.flatMap(h=>h.route==='benchmark'?h.result.results.map((r,i)=>({label:h.params.query+' #'+h.params.id+(i?' · indexed':' · scan'),ms:r.ms})):h.route==='range'?[{label:h.params.start+' → '+h.params.end,ms:h.result.ms}]:[]).filter(r=>r.ms>=threshold);
   $('#slow').innerHTML=slow.length?slow.slice(0,6).map(r=>'<p>'+r.label+' &nbsp; <b>'+ms(r.ms)+'</b></p>').join(''):'<p>No queries above this threshold.</p>';
   const max=Math.max(...recent.map(h=>h.elapsed),1);
   $('#traffic').innerHTML=recent.map(h=>'<p>/api/'+h.route+' &nbsp; '+ms(h.elapsed)+'</p>'+bar(h.elapsed/max)).join('');
   $('#download').disabled=!history.length;
   $('#stats').innerHTML=tile('API calls',history.length)+tile('Slow measurements',slow.length);
 }
 function bind(id,target,fn){
   const button=$(id),out=$(target);
   button.onclick=async()=>{
     button.disabled=true;out.textContent='Running locally…';
     try{await fn(out)}catch(e){out.textContent=e.message}
     finally{button.disabled=false}
   };
 }
 live.onclick=async()=>{
   tabs.forEach(b=>b.classList.remove('active'));live.classList.add('active');
   $('#metrics').innerHTML='';$('#export').hidden=true;
   $('.title small').textContent='vendora_demo   /   Synthetic data · this computer only';
   $('footer').textContent='Live MySQL playground · The other tabs show saved team experiments.';
   badge.textContent='Connecting…';
   view.innerHTML=`<div class="grid"><div>
   <section><h2>Index simulator</h2><p>Run the same read twice, with secondary indexes ignored and with a selected index forced.</p>
   <div class="flex"><select style="margin:0" id="query" aria-label="Query"><option>Events by session</option><option>Events by store</option><option>Checkouts by store</option></select>
   <label><span id="kind">Session</span> ID <input type="number" id="value" min="1" max="10007" value="42"></label></div>
   <p id="limit">Choose a session from 1 to 10,007.</p>
   <div class="flex"><button class="active" id="run">▶ &nbsp; Run benchmark</button><button id="lookup">Test lookup API</button></div>
   <div id="result" aria-live="polite"></div></section>
   <section><h2>Live partition explorer</h2><p>Pick an inclusive range in 2026. Purple months are selected by MySQL EXPLAIN.</p>
   <div class="flex"><input aria-label="From" type="date" min="2026-01-01" max="2026-12-31" id="start" value="2026-09-06"><input aria-label="Through" type="date" min="2026-01-01" max="2026-12-31" id="end" value="2026-09-12"><button id="range">Inspect dates</button></div><div id="months"></div></section></div>
   <div><section><div class="flex"><h2>API monitor</h2><button id="download">↓ Export JSON</button></div>
   <div class="pair" id="stats"></div><p>Browser round trip for Lab endpoints · latest 20 successful requests in this tab</p><div id="traffic"></div></section>
   <section><h2>Slow query detector</h2><p>Benchmark medians and date queries · latest six matches</p><label>Threshold (ms) <input id="threshold" type="number" min="0" value="${threshold}"></label><div id="slow"></div></section></div></div>`;
   $('#threshold').oninput=e=>{threshold=Math.max(0,+e.target.value);monitor()};
   $('#download').onclick=()=>{
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([JSON.stringify({database:'vendora_demo',synthetic:true,threshold,history},null,2)],{type:'application/json'}));
      a.download='vendora-live-report.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500);
   };
   const params=()=>({query:modes[$('#query').selectedIndex],id:String(Number($('#value').value))});
   $('#query').onchange=e=>{
     const store=e.target.selectedIndex>0;
     $('#kind').textContent=store?'Store':'Session';$('#value').max=store?200:10007;
     $('#limit').textContent=store?'Choose a store from 1 to 200.':'Choose a session from 1 to 10,007.';
     $('#value').value=42;$('#result').textContent='';
   };
   bind('#lookup','#result',async out=>{
      const p=params(),r=await call('lookup',p);
      out.innerHTML=tile(p.query+' #'+p.id,r.matches+' matching events');
   });
   bind('#run','#result',async out=>{
      const p=params(),r=await call('benchmark',p);
      const [a,b]=r.results;
      const max=Math.max(a.ms,b.ms,.001);
      out.innerHTML=`<p class="gain">✓ ${p.query} #${p.id} · Both returned ${r.count} · ${r.key}</p>
      ${pair(tile('Scan',ms(a.ms)),tile('Indexed',ms(b.ms)))}
      ${bar(100*a.ms/max,'#ef9d75')}<br>${bar(100*b.ms/max)}
      <p>Median of 3 timed reads after warm-up · includes local database round trip. Plans measured separately.</p>`+
      r.results.map((x,i)=>`<details ${i?'open':''}><summary>EXPLAIN ANALYZE · ${i?'Indexed':'Scan'}</summary><p>Trials (ms) · ${x.times.join(' / ')}</p><pre></pre></details>`).join('');
      out.querySelectorAll('pre').forEach((el,i)=>el.textContent=r.results[i].sql+'\n\n'+r.results[i].plan);
   });
   bind('#range','#months',async out=>{
      const r=await call('range',{start:$('#start').value,end:$('#end').value});
      out.innerHTML='<div class="months">'+Array.from({length:12},(_,i)=>'<b class="'+(r.parts.includes('m'+String(i+1).padStart(2,'0'))?'active':'')+'">'+new Date(2026,i,1).toLocaleString('en',{month:'short'})+'</b>').join('')+'</div>'+tile(r.parts.length+' of 12 partitions',r.count+' events · '+ms(r.ms))+'<pre></pre>';
      out.querySelector('pre').textContent=r.sql;
   });
   monitor();
   try{
     const info=await call('info');
     if(!live.classList.contains('active'))return;
     badge.textContent='●  Local MySQL '+info.version;
     $('.title small').textContent='vendora_demo   /   '+info.count.toLocaleString('en-US')+' synthetic events · '+info.stores+' stores · 12 partitions';
   }catch{if(live.classList.contains('active'))badge.textContent='Offline'}
 };

}
