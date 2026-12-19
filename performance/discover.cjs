const fs=require('fs'),v=require('./kibana.json'),root='http://127.0.0.1:5601/api/saved_objects/search/vendora-local-products';
(async()=>{
const existing=await fetch(root);
if(existing.status===404){
 const body={attributes:{title:'Vendora · Product requests',description:'Marketplace requests recorded by Vendora',columns:['method','path','status','ms'],sort:[['@timestamp','desc']],kibanaSavedObjectMeta:{searchSourceJSON:JSON.stringify({indexRefName:'kibanaSavedObjectMeta.searchSourceJSON.index',query:{language:'kuery',query:'path : "/api/products"'},filter:[]})}},references:[{type:'index-pattern',id:v.id,name:'kibanaSavedObjectMeta.searchSourceJSON.index'}]};
 const r=await fetch(root,{method:'POST',headers:{'content-type':'application/json','kbn-xsrf':'lab'},body:JSON.stringify(body)});if(!r.ok)throw Error(await r.text());
}
const saved=await (await fetch(root)).json();console.log(saved.id,saved.attributes.title,saved.references[0].id===v.id);
fs.writeFileSync('discover.json',JSON.stringify(saved,null,2))
})()
