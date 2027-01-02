const fs=require("fs"),path=require("path"),assert=require("node:assert/strict"),{JSDOM}=require("jsdom");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const html=read("www/index.html"),listJs=read("www/js/lists.js");
const CP=x=>JSON.parse(JSON.stringify(x)),key="cortana_mobile_lists_v1";
let snapshot={v:1,revision:0,lists:[{id:"default-shopping",name:"Shopping",items:[]},{id:"default-todo",name:"To-do",items:[]}]};
const receipts=new Map();let failAfterCommit=false,posts=0;
function client(){
 const dom=new JSDOM(html,{url:"https://local.invalid",runScripts:"outside-only",pretendToBeVisual:true}),w=dom.window;
 let online=true;const $=id=>w.document.getElementById(id);
 w.CortanaEcosystem={connected:()=>online?{url:"https://core.invalid",token:"test"}:null,randomId:()=>require("crypto").randomUUID().replaceAll("-",""),deviceId:()=>"test-device",
 async request(url,{method,body}={}){if(!online)throw Error("offline");assert.equal(url,"/api/shared-lists");if(method!=="POST")return{status:200,json:CP(snapshot)};
  posts++;if(receipts.has(body.operationId))return{status:200,json:CP(receipts.get(body.operationId))};
  if(body.baseRevision!==snapshot.revision)return{status:409,json:CP(snapshot)};
  snapshot={v:1,revision:snapshot.revision+1,lists:CP(body.lists)};receipts.set(body.operationId,CP(snapshot));
  if(failAfterCommit){failAfterCommit=false;throw Error("lost response");}return{status:200,json:CP(snapshot)};
 }};
 w.eval(listJs);$("btn-schedule-lists").click();
 return {w,$,dom,offline(){online=false},online(){online=true},async sync(){await w.CortanaLists.sync();await new Promise(r=>setImmediate(r));},state:()=>JSON.parse(w.localStorage.getItem(key)),
 add(text){$("list-item-input").value=text;$("list-item-form").dispatchEvent(new w.Event("submit",{cancelable:true}));}};
}
(async()=>{
 const a=client(),b=client();await a.sync();await b.sync();
 a.add("Milk");await a.sync();await b.sync();assert.equal(b.state().lists[0].items[0].text,"Milk");
 b.offline();b.add("Bread");assert(b.state().sync.dirty);a.add("Eggs");await a.sync();b.online();await b.sync();assert(b.state().sync.conflict,"stale edit must conflict");assert(b.state().lists[0].items.some(i=>i.text==="Bread"));
 b.$("btn-lists-merge").click();await b.sync();await a.sync();assert.deepEqual(a.state().lists[0].items.map(i=>i.text).sort(),["Bread","Eggs","Milk"]);
 failAfterCommit=true;a.add("Coffee");await new Promise(r=>setImmediate(r));await a.sync();assert.equal(snapshot.lists[0].items.filter(i=>i.text==="Coffee").length,1);await b.sync();assert(b.state().lists[0].items.some(i=>i.text==="Coffee"));
 assert(posts>=4);a.dom.window.close();b.dom.window.close();console.log("Shared lists: two-client propagation, offline conflict, explicit merge, lost-response idempotence PASS");
})().catch(e=>{console.error(e);process.exit(1);});
