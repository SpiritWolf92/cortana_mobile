/* Run the actual HTML, app navigation and list controller in jsdom with a shared device-storage mock. */
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {JSDOM}=require("jsdom");
const root=path.join(__dirname,"..");
const html=fs.readFileSync(path.join(root,"www/index.html"),"utf8");
const terminal=fs.readFileSync(path.join(root,"www/js/terminal.js"),"utf8");
const app=fs.readFileSync(path.join(root,"www/js/app.js"),"utf8");
const lists=fs.readFileSync(path.join(root,"www/js/lists.js"),"utf8");
const key="cortana_mobile_lists_v1", saved=new Map();
let failWrites=false, serverCalls=0;
const backing={getItem:k=>saved.has(k)?saved.get(k):null,setItem:(k,v)=>{if(k===key&&failWrites)throw Error("quota");saved.set(k,String(v));},removeItem:k=>saved.delete(k)};
async function setup(){
  const dom=new JSDOM(html,{url:"https://cortana.local",runScripts:"outside-only",pretendToBeVisual:true});
  const w=dom.window,$=id=>w.document.getElementById(id);
  Object.defineProperty(w,"localStorage",{value:backing});
  w.CORTANA_API={normalizeUrl:s=>s,fetchStatus:async()=>{serverCalls++;return {};},sendChat:async()=>{serverCalls++;return {};},sendVoiceWav:async()=>{serverCalls++;return {};},fetchHistory:async()=>{serverCalls++;return [];},wsUrl:()=>"wss://cortana.local/ws"};
  w.CortanaUpdater={checkForUpdates:async()=>{}};
  w.CortanaWidget={saveConfig:()=>{},warmLocalSpeechAsync:()=>{},getLocalSpeechWarmStatus:()=>"ready",getDeviceStateJson:()=>JSON.stringify({phoneActionsEnabled:false,localFastPathEnabled:true,exactAlarmAllowed:false}),listAlarmsJson:()=>JSON.stringify({alarms:[],exactAllowed:false,ringingId:""})};
  w.eval(terminal);w.eval(fs.readFileSync(path.join(root,"www/js/voice-feedback.js"),"utf8"));w.eval(app);w.eval(lists);await new Promise(resolve=>setImmediate(resolve));
  const submit=id=>$(id).dispatchEvent(new w.Event("submit",{cancelable:true}));
  return {dom,w,$,submit};
}
(async()=>{
let a=await setup(),{w,$,submit}=a;
const visible=id=>!$(id).classList.contains("hidden");
assert.equal(w.document.querySelectorAll(".hud-tab").length,5,"five existing tabs retained");
assert($("screen-landing").classList.contains("active"));
assert.equal($("btn-landing-lists"),null,"no list shortcut on landing");
$("btn-offline-console").click();$("btn-open-alarms").click();$("btn-schedule-lists").click();assert(visible("lists-backdrop"));
assert.equal($("lists-picker").options.length,2);assert.equal($("lists-picker").selectedOptions[0].textContent,"Shopping");
$("btn-new-list").click();$("list-name-input").value="Trip <img src=x onerror=alert(1)>";submit("list-name-form");
assert.equal($("lists-picker").selectedOptions[0].textContent,"Trip <img src=x onerror=alert(1)>");
assert(!$("lists-backdrop").querySelector("img"),"list names rendered as text");
$("btn-rename-list").click();$("list-name-input").value="Holiday packing";submit("list-name-form");
assert.equal($("lists-picker").selectedOptions[0].textContent,"Holiday packing");
$("list-item-input").value="<script>bad()</script>";submit("list-item-form");
$("list-item-input").value="Shoes";submit("list-item-form");
$("list-item-input").value="  ";submit("list-item-form");
assert.equal($("lists-items").querySelectorAll(".lists-item").length,2);
assert(!$("lists-items").querySelector("script"),"item text never treated as markup");
const checks=()=>$("lists-items").querySelectorAll('input[type="checkbox"]');
checks()[1].checked=true;checks()[1].dispatchEvent(new w.Event("change"));
assert.equal($("list-progress").textContent,"1 / 2 complete");
failWrites=true;checks()[1].checked=false;checks()[1].dispatchEvent(new w.Event("change"));
assert(checks()[1].checked,"failed storage write reverts checkbox");assert(visible("lists-error"));failWrites=false;
$("lists-items").querySelector('[aria-label="Edit Shoes"]').click();
const edit=$("lists-items").querySelector(".lists-item-editor");edit.querySelector("input").value="Hiking shoes";edit.dispatchEvent(new w.Event("submit",{cancelable:true}));
assert.equal(checks()[1].getAttribute("aria-label"),"Hiking shoes");assert(checks()[1].checked,"rename preserves completion");
$("lists-items").querySelector('[aria-label="Remove Hiking shoes"]').click();assert(visible("lists-confirm"));
assert(w.CortanaBackHandler());assert(!visible("lists-confirm"));assert.equal(checks().length,2,"Back cancels deletion without altering items");
$("lists-items").querySelector('[aria-label="Remove <script>bad()</script>"]').click();$("btn-confirm-lists-delete").click();
assert.equal(checks().length,1);assert(checks()[0].checked);
$("btn-close-lists").click();assert(!visible("lists-backdrop"));assert($("screen-chat").classList.contains("active"));assert(visible("alarms-backdrop"));
a.dom.window.close();
// Recreate WebView DOM using the same local storage. List identity, content and checked state persist.
a=await setup();({w,$,submit}=a);$("btn-offline-console").click();$("btn-open-alarms").click();$("btn-schedule-lists").click();assert.equal($("lists-picker").selectedOptions[0].textContent,"Holiday packing");assert.equal(checks().length,1);assert(checks()[0].checked);
$("btn-delete-list").click();$("btn-cancel-lists-delete").click();assert.equal($("lists-picker").options.length,3);
$("btn-delete-list").click();$("btn-confirm-lists-delete").click();assert.equal($("lists-picker").options.length,2);
assert.equal(JSON.parse(saved.get(key)).lists.length,2);
$("btn-close-lists").click();assert(visible("alarms-backdrop"));
$("btn-schedule-lists").click();assert(visible("lists-backdrop"));assert(w.CortanaBackHandler());assert(!visible("lists-backdrop"));assert(visible("alarms-backdrop"));
assert(w.CortanaBackHandler());assert(!visible("alarms-backdrop"));assert.equal(serverCalls,0,"offline list panel never contacts Core");
// Corrupt data is reported, retained verbatim, and edits are disabled instead of wiping it.
const malformed="{\"version\":1,\"lists\":null}";saved.set(key,malformed);
$("btn-open-alarms").click();$("btn-schedule-lists").click();assert(visible("lists-error"));assert($("btn-new-list").disabled);assert.equal(saved.get(key),malformed);
a.dom.window.close();
console.log("LISTS v0.3.8 real DOM/storage: entry only from Schedule, CRUD, check states, reload persistence, safe markup, deletion/back, write failure and preservation of corrupt data PASS");

})().catch(e=>{console.error(e);process.exit(1)});
