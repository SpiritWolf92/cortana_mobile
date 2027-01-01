(() => {
  "use strict";
  const KEY="cortana_operator_callsign_v1";
  const normalCallsign=(value)=>String(value||"").trim().replace(/[^a-zA-Z0-9 _.-]/g,"").slice(0,32)||"OPERATOR";
  function start({bridge,probeLink,hasPairing,doc=document,store=localStorage,delay=ms=>new Promise(resolve=>setTimeout(resolve,ms)),now=()=>Date.now()}){
    const $=id=>doc.getElementById(id);
    const panel=$("terminal-init"), prompt=$("terminal-command"), skip=$("btn-terminal-skip"), callsign=$("terminal-callsign");
    if(!panel||!prompt||!skip||!callsign)return Promise.resolve();
    let operator="OPERATOR";
    try{operator=normalCallsign(store.getItem(KEY));}catch(_){}
    callsign.value=operator;
    callsign.addEventListener("change",()=>{
      operator=normalCallsign(callsign.value); callsign.value=operator;
      try{store.setItem(KEY,operator);}catch(_){}
    });
    panel.classList.remove("hidden");
    let finished=false;
    const command=()=>"> initialize --operator "+operator;
    let cursor=0;
    const type=async()=>{
      while(!finished&&cursor<command().length){
        prompt.textContent=command().slice(0,++cursor);
        await delay(25);
      }
    };
    void type();
    const set=(id,value)=>{$(id).textContent=value;};
    // No raw token, URL, error strings or credentials enter the diagnostic surface.
    let local="UNAVAILABLE";
    try{
      if(bridge&&typeof bridge.getDeviceStateJson==="function"){
        const state=JSON.parse(bridge.getDeviceStateJson());
        local=state.phoneActionsEnabled?"ENABLED":"OPT-IN REQUIRED";
      }
    }catch(_){}
    set("terminal-local",local);
    const speech=(async()=>{
      let status="unavailable";
      try{
        if(typeof bridge?.warmLocalSpeechAsync==="function"&&typeof bridge?.getLocalSpeechWarmStatus==="function"){
          bridge.warmLocalSpeechAsync();
          const deadline=now()+15000;
          do{
            status=bridge.getLocalSpeechWarmStatus();
            if(status!=="warming"&&status!=="idle")break;
            if(now()>=deadline){status="warming";break;}
            await delay(125);
          }while(true);
        }
      }catch(_){status="unavailable";}
      set("terminal-speech",status==="ready"?"READY":status==="warming"?"STILL WARMING":"UNAVAILABLE");
      $("landing-core").textContent=local==="UNAVAILABLE"?"UNAVAILABLE":status==="ready"?"READY":"LOCAL AVAILABLE";
      // Local navigation is never blocked by the desktop.
      skip.disabled=false;
    })();
    skip.addEventListener("click",()=>{if(!skip.disabled){finished=true;prompt.textContent=command();panel.classList.add("hidden");}});
    const link=(async()=>{
      let result="NOT PAIRED";
      if(hasPairing){
        try{result=await probeLink()?"AUTHENTICATED":"OFFLINE / UNREACHABLE";}
        catch(_){result="OFFLINE / UNREACHABLE";}
      }
      set("terminal-link",result);
      if($("screen-landing").classList.contains("active"))set("landing-link","PC LINK: "+result);
    })();
    return Promise.all([speech,link]).then(()=>{finished=true;prompt.textContent=command();});
  }
  window.CortanaTerminal={start,normalCallsign};
})();
