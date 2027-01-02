const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),cp=require("node:child_process"),{pathToFileURL}=require("node:url");
const root=path.join(__dirname,"..");
const browser=process.env.CORTANA_TEST_BROWSER||["C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe","C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe","/usr/bin/google-chrome","/usr/bin/chromium"].find(p=>fs.existsSync(p));
assert(browser,"Set CORTANA_TEST_BROWSER to Chromium or Edge for real Settings layout checks");
const css=fs.readFileSync(path.join(root,"www/css/style.css"),"utf8"),html=fs.readFileSync(path.join(root,"www/index.html"),"utf8");
const settings=html.match(/<div id="prefs-backdrop"[\s\S]*?(?=\s*<!-- ALARMS \/\/ glass dashboard -->)/)[0].replace('class="sheet-backdrop hidden"','class="sheet-backdrop"');
const sizes=[[320,560],[360,579],[393,740],[430,880],[640,360],[800,1280]];
const src='<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body>'+settings+'</body></html>';
function probe(sizes,markup){
 const out=[];
 for(const [w,h] of sizes){
  const f=document.createElement('iframe');f.style.cssText='display:block;width:'+w+'px;height:'+h+'px;border:0';
  f.onload=()=>{
   const d=f.contentDocument,s=d.querySelector('#prefs-backdrop>.sheet'),advanced=d.querySelector('#prefs-advanced'),close=d.querySelector('#btn-close-prefs');
   d.querySelector('#prefs-core-readiness').textContent='Connected · Core readiness unconfirmed';
   d.querySelector('#meta-wake-status').textContent='mic_silenced: Android temporarily silenced microphone';
   d.querySelector('#meta-native-voice-route').textContent='registration refreshed · HTTP 401';
   const initialCollapsed=!advanced.open&&d.querySelector('#meta-exit-reason').getBoundingClientRect().height===0;
   const rect=s.getBoundingClientRect(), sections=[...s.querySelectorAll('.prefs-group')].map(e=>e.getBoundingClientRect());
   const groupsFit=sections.every((r,i)=>r.left>=rect.left-1&&r.right<=rect.right+1&&(!i||sections[i-1].bottom<=r.top+1));
   const noHorizontal=s.scrollWidth<=s.clientWidth+1&&d.documentElement.scrollWidth<=w+1;
   s.scrollTop=s.scrollHeight;
   const summary=advanced.querySelector('summary'),sum=summary.getBoundingClientRect();
   const summaryReachable=sum.bottom<=rect.bottom+1&&sum.top>=rect.top-1;
   summary.click();s.scrollTop=s.scrollHeight;
   const last=d.querySelector('#meta-exit-reason').getBoundingClientRect(),closeRect=close.getBoundingClientRect();
   const diagnosticsReachable=advanced.open&&last.height>0&&last.bottom<=rect.bottom+1&&last.top>=rect.top-1;
   const stickyClose=closeRect.height>0&&closeRect.top>=0&&closeRect.bottom<=h+1;
   out.push({w,h,groupsFit,noHorizontal,initialCollapsed,summaryReachable,diagnosticsReachable,stickyClose});
   if(out.length===sizes.length)document.querySelector('#result').textContent=JSON.stringify(out);
  };f.srcdoc=markup;document.body.append(f);
 }
}
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"cortana-settings-layout-")),file=path.join(tmp,"layout.html");
const page='<!doctype html><body><pre id="result">PENDING</pre><script>('+probe.toString()+')('+JSON.stringify(sizes)+','+JSON.stringify(src)+');<\/script>';
fs.writeFileSync(file,page);
const args=["--headless=new","--disable-gpu","--no-first-run","--no-default-browser-check","--user-data-dir="+path.join(tmp,"profile"),"--window-size=800,600","--virtual-time-budget=5000","--dump-dom",pathToFileURL(file).href];
const result=cp.spawnSync(browser,args,{encoding:"utf8",timeout:35000,maxBuffer:16*1024*1024,windowsHide:true});
if(result.error)throw result.error;assert.equal(result.status,0,result.stderr);
const match=result.stdout.match(/<pre id="result">(\[[\s\S]*?\])<\/pre>/);assert(match,"Chromium did not return Settings geometry");const list=JSON.parse(match[1]);assert.equal(list.length,sizes.length);
for(const x of list){console.log(JSON.stringify(x));for(const key of ["groupsFit","noHorizontal","initialCollapsed","summaryReachable","diagnosticsReachable","stickyClose"])assert(x[key],key+" at "+x.w+"x"+x.h);}
console.log("SETTINGS LAYOUT PASS: six real phone/tablet/landscape viewports, sticky close, scroll and diagnostics");

