/* Executes the real app.js against a DOM and a deterministic native bridge.
   Android AlarmManager/audio permissions and native rendering still need device testing. */
const assert=require("node:assert/strict");
const fs=require("node:fs"), path=require("node:path");
const {JSDOM}=require("jsdom");
const root=path.join(__dirname,"..");
const html=fs.readFileSync(path.join(root,"www/index.html"),"utf8");
const code=fs.readFileSync(path.join(root,"www/js/app.js"),"utf8");
const terminal=fs.readFileSync(path.join(root,"www/js/terminal.js"),"utf8");
const wait=()=>new Promise(r=>setTimeout(r,10));
(async()=>{
 const dom=new JSDOM(html,{url:"https://cortana.local",runScripts:"outside-only",pretendToBeVisual:true});
 const w=dom.window,$=id=>w.document.getElementById(id);
 const alarms=[{id:"a",hour:6,minute:20,enabled:true,label:"Wake up",triggerAtMs:Date.now()+3600000,repeatMask:62,volume:40,snoozeMinutes:5,vibrate:true,dayMinutes:[-1,-1,-1,-1,-1,-1,-1]},
 {id:"b",hour:7,minute:0,enabled:false,label:"Secondary",triggerAtMs:Date.now()+7200000,repeatMask:0}];
 let saved=null,skip=0,server=0,cmds=0,localStatus="succeeded",localMatch=true;
 w.CORTANA_API={normalizeUrl:s=>s,fetchStatus:async()=>{server++;return {version:"0.8.73"};},sendChat:async()=>{server++;return {reply:"Server reply"};},sendVoiceWav:async()=>{server++;return {reply:"Voice reply"};},fetchHistory:async()=>[],wsUrl:()=> "wss://cortana.local/ws"};
 w.CortanaUpdater={checkForUpdates:async()=>{}};
 w.CortanaWidget={
   saveConfig:()=>{}, warmLocalSpeechAsync:()=>{}, getLocalSpeechWarmStatus:()=>"ready", getDeviceStateJson:()=>JSON.stringify({phoneActionsEnabled:false,localFastPathEnabled:true,exactAlarmAllowed:true,dndAllowed:true}),
   listAlarmsJson:()=>JSON.stringify({alarms,exactAllowed:true,ringingId:""}),
   tryLocalCommand:()=>{cmds++;return JSON.stringify({matched:localMatch,status:localStatus,reply:"Local "+localStatus,latencyMs:12});},
   tryLocalVoiceWav:()=>JSON.stringify({matched:true,status:"denied",reply:"Local voice denied",transcript:"Turn on DND"}),
   saveAlarmJson:json=>{saved=JSON.parse(json);return "succeeded";},
   setAlarmEnabled:(id,on)=>{alarms.find(a=>a.id===id).enabled=on;return "succeeded";},
   skipNextAlarm:id=>{skip++;alarms.find(a=>a.id===id).skipAtMs=Date.now()+3600000;return "succeeded";},
   chooseAlarmTone:(_existing,id)=>{w.toneResult={requestId:id,selected:true,uri:"content://media/internal/audio/media/1",title:"Oxygen"};},
   getAlarmToneSelection:()=>JSON.stringify(w.toneResult||{}),
   cancelAlarm:()=>{}
 };
 w.CortanaWav={startRecording:async()=>({stop:async()=>new w.Blob(["wav"],{type:"audio/wav"})})};
 w.eval(terminal);w.eval(fs.readFileSync(path.join(root,"www/js/voice-feedback.js"),"utf8"));w.eval(code);await wait();
 assert($("screen-landing").classList.contains("active"));
 assert.equal($("landing-core").textContent,"READY");
 assert(!$("btn-offline-console").disabled);
 $("btn-offline-console").click();
 assert($("screen-chat").classList.contains("active"));
 assert.equal($("status-text").textContent,"OFFLINE");
 assert.equal($("conn-dot").dataset.conn,"offline");
 $("btn-open-prefs").click();
 assert(!$("prefs-advanced").open);$("prefs-advanced").open=true;assert($("prefs-advanced").open);
 $("btn-prefs-updates").click();assert($("prefs-backdrop").classList.contains("hidden"));assert(!$("update-backdrop").classList.contains("hidden"));
 $("btn-close-update").click();assert($("update-backdrop").classList.contains("hidden"));assert.equal(server,0);

 for(const status of ["succeeded","denied","failed"]){
   localStatus=status;
   $("chat-input").value="Turn on flashlight";$("btn-send").click();await wait();
 }
 assert.equal(cmds,3);assert.equal(server,0);
 localMatch=false;$("chat-input").value="Tell me a joke";$("btn-send").click();await wait();
 assert.equal(server,0);assert.match($("chat-log").textContent,/PC brain not connected/);
 $("btn-mic").click();await new Promise(r=>setTimeout(r,250));$("btn-mic").click();await wait();await wait();
 assert.match($("chat-log").textContent,/Local voice denied/);assert.equal(server,0);
 $("btn-open-alarms").click();
 assert.equal(w.document.querySelectorAll(".alarm-card.enabled").length,1);
 assert.equal(w.document.querySelectorAll(".alarm-card.disabled").length,1);
 w.document.querySelector(".alarm-card.enabled .alarm-skip").click();assert.equal(skip,1);
 $("btn-add-alarm").click();
 assert(!$("schedule-fab-menu").classList.contains("hidden"));
 assert.equal($("btn-add-alarm").getAttribute("aria-expanded"),"true");
 assert($("alarm-editor").classList.contains("hidden"));
 $("btn-fab-repeat").click();
 assert($("schedule-fab-menu").classList.contains("hidden"));
 assert(!$("alarm-editor").classList.contains("hidden"));
 assert.equal($("alarm-editor-title").textContent,"REPEATING ALARM");
 assert.equal([...$("alarm-days").children].reduce((mask,row,d)=>mask|(row.querySelector('input[type="checkbox"]').checked?1<<d:0),0),62);
 $("btn-editor-cancel").click();
 $("btn-add-alarm").click();
 $("btn-fab-timer").click();
 assert(!$("timer-editor").classList.contains("hidden"));
 $("btn-timer-cancel").click();
 $("btn-add-alarm").click();
 $("btn-fab-single").click();
 assert($("schedule-fab-menu").classList.contains("hidden"));
 assert.equal($("btn-add-alarm").getAttribute("aria-expanded"),"false");
 assert(!$("alarm-editor").classList.contains("hidden"));
 assert.equal($("alarm-editor-title").textContent,"SINGLE ALARM");
 assert.equal([...$("alarm-days").children].reduce((mask,row,d)=>mask|(row.querySelector('input[type="checkbox"]').checked?1<<d:0),0),0);
 $("input-alarm-time").value="06:00";$("input-alarm-time").dispatchEvent(new w.Event("change"));
 $("input-alarm-label").value="Weekdays";$("alarm-volume").value="40";
 const mon=$("alarm-days").children[1], fri=$("alarm-days").children[5];
 for(const row of [mon,fri]){const c=row.querySelector('input[type="checkbox"]');c.checked=true;c.dispatchEvent(new w.Event("change"));}
 const mt=mon.querySelector('input[type="time"]');mt.value="05:45";mt.dispatchEvent(new w.Event("change"));
 $("btn-alarm-tone").click();
 w.dispatchEvent(new w.Event("focus"));
 // The bridge sends the selected tone through the settings/alarms refresh on resume.
 assert.equal($("alarm-tone-title").textContent,"Oxygen");
 $("alarm-add-form").dispatchEvent(new w.Event("submit",{cancelable:true}));
 assert.equal(saved.repeatMask,34);assert.equal(saved.dayMinutes[1],345);assert.equal(saved.dayMinutes[5],-1);
 assert.equal(saved.toneTitle,"Oxygen");assert.equal(saved.volume,40);
 assert($("alarm-editor").classList.contains("hidden"));
 $("btn-close-alarms").click();$("btn-open-prefs").click();$("btn-open-settings").click();
 assert(!$("settings-backdrop").classList.contains("hidden"));assert($("prefs-backdrop").classList.contains("hidden"));
 $("btn-close-settings").click();$("btn-open-update").click();assert(!$("update-backdrop").classList.contains("hidden"));
 dom.window.close();
 console.log("Real UI DOM: landing, offline text/PTT no-retry, status, cards, skip, editor schedule/tone and tabs PASS");
})().catch(e=>{console.error(e);process.exit(1)});
