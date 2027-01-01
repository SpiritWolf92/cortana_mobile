const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {JSDOM}=require("jsdom");
const root=path.join(__dirname,".."), html=fs.readFileSync(path.join(root,"www/index.html"),"utf8"), code=fs.readFileSync(path.join(root,"www/js/terminal.js"),"utf8");
const wait=()=>new Promise(resolve=>setImmediate(resolve));
function stub(){
 const dom=new JSDOM(html,{url:"https://cortana.local",runScripts:"outside-only"});
 const w=dom.window,$=id=>w.document.getElementById(id);
 w.localStorage.setItem("cortana_operator_callsign_v1","KENDALL");w.eval(code);
 return {dom,w,$,terminal:w.CortanaTerminal};
}
(async()=>{
 const f=stub(),{$,terminal}=f;let status="warming",resolveLink,resolveDelay;
 const delay=()=>new Promise(r=>{resolveDelay=r});
 const link=new Promise(r=>resolveLink=r);const order=[];
 const start=terminal.start({bridge:{getDeviceStateJson:()=>JSON.stringify({localFastPathEnabled:true}),warmLocalSpeechAsync:()=>order.push("warm"),getLocalSpeechWarmStatus:()=>status},probeLink:()=>{order.push("link");return link},hasPairing:true,delay,doc:f.w.document,store:f.w.localStorage});
 assert.deepEqual(order,["warm","link"]);assert($("btn-initialize-link").disabled);assert($("btn-offline-console").disabled);assert.equal($("landing-core").textContent,"WARMING");
 status="ready";resolveDelay();await wait();
 assert($("btn-initialize-link").disabled,"auth check must finish too");assert($("btn-offline-console").disabled);
 resolveLink(true);await start;assert(!$("btn-initialize-link").disabled);assert(!$("btn-offline-console").disabled);assert(terminal.isSpeechReady());
 assert.equal($("terminal-boot-state").textContent,"ACCESS GRANTED · LINK READY");assert.equal($("terminal-command").textContent,"> initialize --operator KENDALL");assert.equal($("terminal-password-mask").textContent,"xxxxxxxx");
 assert.equal($("btn-landing-lists"),null);assert(!$("screen-landing").textContent.includes("decorative only"));assert(!$("screen-landing").textContent.includes("UNSC HUB"));
 $("terminal-callsign").value="<script>Blue 1";$("terminal-callsign").dispatchEvent(new f.w.Event("change"));assert.equal(f.w.localStorage.getItem("cortana_operator_callsign_v1"),"scriptBlue 1");f.dom.window.close();
 const offline=stub();await offline.terminal.start({bridge:{getDeviceStateJson:()=>"{}",warmLocalSpeechAsync:()=>{},getLocalSpeechWarmStatus:()=>"ready"},probeLink:()=>{throw Error("must not call")},hasPairing:false,delay:async()=>{},doc:offline.w.document,store:offline.w.localStorage});assert(!offline.$("btn-offline-console").disabled);assert(!offline.$("btn-initialize-link").disabled);assert.equal(offline.$("terminal-link").textContent,"NOT PAIRED");offline.dom.window.close();
 const failure=stub();let warm="unavailable";const options={bridge:{getDeviceStateJson:()=>"{}",warmLocalSpeechAsync:()=>{},getLocalSpeechWarmStatus:()=>warm},probeLink:()=>Promise.reject(Error("secret-token")),hasPairing:true,delay:async()=>{},doc:failure.w.document,store:failure.w.localStorage};await failure.terminal.start(options);assert(failure.$("btn-initialize-link").disabled);assert(!failure.terminal.isSpeechReady());assert.equal(failure.$("btn-offline-console").textContent,"OFFLINE CONSOLE (TEXT ONLY)");assert.equal(failure.$("terminal-link").textContent,"OFFLINE / UNREACHABLE");assert(!failure.$("screen-landing").textContent.includes("secret-token"));warm="ready";failure.$("btn-terminal-retry").click();await wait();assert(!failure.$("btn-initialize-link").disabled);assert(failure.terminal.isSpeechReady());failure.dom.window.close();
 const timeout=stub();let t=0;await timeout.terminal.start({bridge:{getDeviceStateJson:()=>"{}",warmLocalSpeechAsync:()=>{},getLocalSpeechWarmStatus:()=>"warming"},probeLink:async()=>true,hasPairing:true,delay:async ms=>{t+=ms},now:()=>t,doc:timeout.w.document,store:timeout.w.localStorage});assert(timeout.$("btn-initialize-link").disabled);assert(timeout.$("btn-offline-console").disabled);assert.equal(timeout.$("terminal-speech").textContent,"STILL WARMING");timeout.dom.window.close();
 console.log("PASS terminal initialization gating: warm and link pending, authenticated, offline, failed, retry, timeout, callsign and no redundant landing controls");
})().catch(e=>{console.error(e);process.exit(1)});
