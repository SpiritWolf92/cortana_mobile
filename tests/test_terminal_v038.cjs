const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../www/js/terminal.js"),"utf8");
function stub(){
 const nodes=new Map();
 function getElementById(id){
   if(!nodes.has(id)){const classes=new Set(id==="screen-landing"?["active"]:["hidden"]);const listeners={};
     nodes.set(id,{textContent:"",value:"",disabled:true,classList:{add:v=>classes.add(v),remove:v=>classes.delete(v),contains:v=>classes.has(v)},addEventListener:(n,fn)=>listeners[n]=fn,fire:n=>listeners[n]?.()});}
   return nodes.get(id);
 }
 const store=new Map([["cortana_operator_callsign_v1","KENDALL"]]);
 const doc={getElementById}; const w={};vm.runInNewContext(source,{window:w,document:doc,localStorage:store,setTimeout});
 return {terminal:w.CortanaTerminal,doc,store,get:getElementById};
}
(async()=>{
 const f=stub(),order=[];let warmReads=0,time=0,resolveLink;
 const link=new Promise(resolve=>resolveLink=resolve);
 const promise=f.terminal.start({doc:f.doc,store:{getItem:k=>f.store.get(k),setItem:(k,v)=>f.store.set(k,v)},hasPairing:true,
   bridge:{getDeviceStateJson:()=>JSON.stringify({phoneActionsEnabled:true}),warmLocalSpeechAsync:()=>order.push("warm"),getLocalSpeechWarmStatus:()=>++warmReads<2?"warming":"ready"},
   probeLink:()=>{order.push("link");return link},delay:async ms=>{time+=ms},now:()=>time});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(order,["warm","link"]);
 assert.equal(f.get("terminal-local").textContent,"ENABLED");
 assert.equal(f.get("terminal-speech").textContent,"READY");
 assert.equal(f.get("btn-terminal-skip").disabled,false,"Local readiness does not wait for the desktop");
 f.get("btn-terminal-skip").fire("click");assert(f.get("terminal-init").classList.contains("hidden"));
 resolveLink(true);await promise;
 assert.equal(f.get("terminal-link").textContent,"AUTHENTICATED");
 assert.equal(f.get("terminal-command").textContent,"> initialize --operator KENDALL");
 assert.equal(f.get("terminal-password-mask").textContent,"xxxxxxxx");
 f.get("terminal-callsign").value="<script>Blue 1";f.get("terminal-callsign").fire("change");
 assert.equal(f.store.get("cortana_operator_callsign_v1"),"scriptBlue 1");
 const offline=stub();
 await offline.terminal.start({doc:offline.doc,store:{getItem:()=>null},hasPairing:false,bridge:null,probeLink:()=>{throw Error("must not call")},delay:async()=>{}});
 assert.equal(offline.get("terminal-link").textContent,"NOT PAIRED");
 assert.equal(offline.get("terminal-speech").textContent,"UNAVAILABLE");
 assert.equal(offline.get("btn-terminal-skip").disabled,false);
 const fail=stub();
 await fail.terminal.start({doc:fail.doc,store:{getItem:()=>null},hasPairing:true,bridge:{getDeviceStateJson:()=>JSON.stringify({phoneActionsEnabled:false,localFastPathEnabled:false}),warmLocalSpeechAsync:()=>{},getLocalSpeechWarmStatus:()=>"unavailable"},probeLink:()=>Promise.reject(Error("secret-token")),delay:async()=>{}});
 assert.equal(fail.get("terminal-local").textContent,"SERVER FIRST");
 assert.equal(fail.get("terminal-link").textContent,"OFFLINE / UNREACHABLE");
 assert.equal(fail.get("landing-link").textContent,"PC LINK: OFFLINE / UNREACHABLE");
 assert(!fail.get("terminal-link").textContent.includes("secret-token"));
 assert.equal(fail.get("btn-terminal-skip").disabled,false);
 console.log("PASS terminal startup entry point: concurrent warm/link, local readiness, skip, sanitized callsign, unpaired/offline/error states");
})().catch(e=>{console.error(e);process.exit(1);});
