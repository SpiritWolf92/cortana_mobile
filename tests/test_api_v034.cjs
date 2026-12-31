/* Actual mobile API: deadlines cover fetch and body reads; no mutation retry. */
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const sandbox={window:{},AbortController,clearTimeout,setTimeout,fetch:null};
vm.createContext(sandbox);vm.runInContext(fs.readFileSync("www/js/api.js","utf8"),sandbox);
const api=sandbox.window.CORTANA_API;
(async()=>{
 let requests=0, signal;
 sandbox.fetch=(_url,opts)=>{requests++;signal=opts.signal;return new Promise(()=>{});};
 await assert.rejects(api._boundedJson("http://local",{},async r=>r.json(),{timeoutMs:25}),/did not respond/);
 assert(signal.aborted);assert.equal(requests,1);
 sandbox.fetch=async()=>({ok:true,json:()=>new Promise(()=>{})});
 await assert.rejects(api._boundedJson("http://local",{},r=>r.json(),{timeoutMs:25,mutation:true}),/may have received/);
 sandbox.fetch=async(url,opts)=>{requests++;return {ok:true,status:200,json:async()=>({activeId:"one",sessions:[]})};};
 const result=await api.fetchSessions("http://local","token");assert.equal(result.activeId,"one");
 assert.equal((await api.newSession("http://local","token")).activeId,"one");
 console.log("Bounded mobile history/sessions/mutation API PASS");
})().catch(e=>{console.error(e);process.exit(1);});
