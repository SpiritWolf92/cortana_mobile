(() => {
  "use strict";
  const KEY="cortana_operator_callsign_v1";
  const normalCallsign=(value)=>String(value||"").trim().replace(/[^a-zA-Z0-9 _.-]/g,"").slice(0,32)||"OPERATOR";
  let speechReady=false;
  function start({bridge,probeLink,hasPairing,doc=document,store=localStorage,delay=ms=>new Promise(resolve=>setTimeout(resolve,ms)),now=()=>Date.now()}){
    const $=id=>doc.getElementById(id);
    const panel=$("terminal-init"), prompt=$("terminal-command"), retry=$("btn-terminal-retry"), callsign=$("terminal-callsign");
    const init=$("btn-initialize-link"),offline=$("btn-offline-console"),masked=$("terminal-password-mask"),boot=$("terminal-boot-state");
    if(!panel||!prompt||!retry||!callsign||!init||!offline||!boot)return Promise.resolve();
    let operator="OPERATOR";
    try{operator=normalCallsign(store.getItem(KEY));}catch(_){}
    callsign.value=operator;
    callsign.addEventListener("change",()=>{
      operator=normalCallsign(callsign.value); callsign.value=operator;
      try{store.setItem(KEY,operator);}catch(_){}
    });
    const set=(id,value)=>{const e=$(id);if(e)e.textContent=value;};
    let running=false,generation=0;
    const run=async()=>{
      if(running)return;
      running=true;speechReady=false;
      const generationId=++generation;
      init.disabled=true;offline.disabled=true;offline.textContent="OFFLINE CONSOLE";
      retry.classList.add("hidden");retry.disabled=true;
      boot.classList.remove("ready");boot.textContent="INITIALIZING · PLEASE WAIT";
      set("landing-core","WARMING");set("terminal-speech","WARMING");set("terminal-link","CHECKING");set("landing-link","PC LINK: CHECKING");
      const cmd="> initialize --operator "+operator, maskText="xxxxxxxx";
      prompt.textContent="";if(masked)masked.textContent="";
      const type=async()=>{
        for(let i=1;running&&generation===generationId&&i<=cmd.length;i++){prompt.textContent=cmd.slice(0,i);await delay(25);}
        for(let i=1;masked&&running&&generation===generationId&&i<=maskText.length;i++){masked.textContent=maskText.slice(0,i);await delay(35);}
      };
      void type();
      let local="UNAVAILABLE";
      try{if(bridge&&typeof bridge.getDeviceStateJson==="function"){
        const state=JSON.parse(bridge.getDeviceStateJson());local=state.localFastPathEnabled!==false?"ENABLED":"SERVER FIRST";
      }}catch(_){}
      set("terminal-local",local);
      const speech=(async()=>{
        let status="unavailable";
        try{
          if(typeof bridge?.warmLocalSpeechAsync==="function"&&typeof bridge?.getLocalSpeechWarmStatus==="function"){
            bridge.warmLocalSpeechAsync();const deadline=now()+45000;
            do {status=bridge.getLocalSpeechWarmStatus();
              if(status!=="warming"&&status!=="idle")break;
              if(now()>=deadline){status="warming";break;}
              await delay(125);
            } while(true);
          }
        }catch(_){status="unavailable";}
        set("terminal-speech",status==="ready"?"READY":status==="warming"?"STILL WARMING":"UNAVAILABLE");
        set("landing-core",status==="ready"?"READY":status==="warming"?"WARMING":"UNAVAILABLE");
        return status;
      })();
      const link=(async()=>{
        let result="NOT PAIRED";
        if(hasPairing)try{result=await probeLink()?"AUTHENTICATED":"OFFLINE / UNREACHABLE";}catch(_){result="OFFLINE / UNREACHABLE";}
        set("terminal-link",result);set("landing-link","PC LINK: "+result);return result;
      })();
      const [status,linkStatus]=await Promise.all([speech,link]);
      running=false;prompt.textContent=cmd;if(masked)masked.textContent=maskText;
      if(status==="ready"){
        speechReady=true;init.disabled=false;offline.disabled=false;
        boot.textContent=linkStatus==="AUTHENTICATED"?"ACCESS GRANTED · LINK READY":"LOCAL ACCESS READY";boot.classList.add("ready");
      }else{
        // No normal initialization while offline ASR is still loading or has failed.
        // Only after an explicit failure may the operator enter the limited text/schedule console.
        retry.classList.remove("hidden");retry.disabled=false;
        boot.textContent=status==="warming"?"STILL WARMING · RETRY":"SPEECH UNAVAILABLE · RETRY OR TEXT ONLY";
        if(status!=="warming"&&local!=="UNAVAILABLE"){offline.textContent="OFFLINE CONSOLE (TEXT ONLY)";offline.disabled=false;}
      }
    };
    retry.addEventListener("click",()=>void run());
    return run();
  }
  window.CortanaTerminal={start,normalCallsign,isSpeechReady:()=>speechReady};
})();
