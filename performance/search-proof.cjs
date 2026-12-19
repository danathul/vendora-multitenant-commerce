const es='http://127.0.0.1:19328', app='http://127.0.0.1:3047', kb='http://127.0.0.1:5601';
const assert=require('node:assert/strict');
async function get(url,data){
 const r=await fetch(url,data?{method:'POST',headers:{'content-type':'application/json','kbn-xsrf':'vendora'},body:JSON.stringify(data)}:{});
 if(!r.ok)throw Error(url+' '+r.status+' '+(await r.text()).slice(0,180));
 return r.json();
}
(async()=>{
 const count=async()=> (await get(es+'/vendora-products/_stats/search'))._all.primaries.search.query_total;
 const before=await count(),start=new Date().toISOString();
 const products=await get(app+'/api/products?q=sku42');
 const after=await count();
 assert(after>before);
 assert(products.some(p=>p.sku==='sku42'&&!p.name.includes('sku42')));
 const esHit=await get(es+'/vendora-products/_search',{query:{match:{sku:'sku42'}}});
 assert(esHit.hits.hits.some(h=>h._id==42));
 let event;
 for(let i=0;i<15&&!event;i++){
 await new Promise(r=>setTimeout(r,1000));
 const result=await get(es+'/vendora-events/_search',{size:1,query:{bool:{filter:[{range:{'@timestamp':{gte:start}}},{term:{'path.keyword':'/api/products'}},{term:{status:200}}]}}});
 event=result.hits.hits[0]?._source;
 }
 assert(event);
 const {method,path,status,ms}=event;
 const proof={start,before,after,id:products[0].id,sku:products[0].sku,title:products[0].name,log:{method,path,status,ms,time:event['@timestamp']},products:(await get(es+'/vendora-products/_count')).count,events:(await get(es+'/vendora-events/_count')).count};
 console.log(proof);
 require('fs').writeFileSync('search.json',JSON.stringify(proof,null,2));
 const health=await get(kb+'/api/status');
 const views=await get(kb+'/api/data_views');
 const view=views.data_view.find(v=>v.title==='vendora-events*')||(await get(kb+'/api/data_views/data_view',{data_view:{title:'vendora-events*',timeFieldName:'@timestamp',name:'Vendora HTTP events'}})).data_view;
 const saved=(await get(kb+'/api/data_views/data_view/'+view.id)).data_view;
 assert.equal(saved.timeFieldName,'@timestamp');
 const evidence={version:health.version.number,level:health.status.overall.level,id:saved.id,title:saved.title,time:saved.timeFieldName};
 console.log(evidence);
 require('fs').writeFileSync('kibana.json',JSON.stringify(evidence,null,2));
})().catch(e=>{console.error(e.message);process.exitCode=1})
