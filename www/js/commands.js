(() => {
  let generation=0;
  const $=id=>document.getElementById(id);
  const status=()=>{try{return JSON.parse(window.CortanaWidget?.getDeviceStateJson?.()||"{}").commandLogPending||"";}catch(_){return "";}};
  async function sync(){
    if(!$("device-commands-panel")||$("device-commands-panel").classList.contains("hidden")||$("chats-backdrop").classList.contains("hidden"))return;
    const id=++generation, list=$("device-commands-list"), note=$("device-commands-note");
    note.textContent="Loading · "+status();
    try{
      const rows=[];let after=0;
      for(let page=0;page<25;page++){
        const {json}=await window.CortanaEcosystem.request("/api/device-commands?after="+after);
        if(id!==generation)return;
        if(!Array.isArray(json.events)||!Number.isInteger(json.next))throw Error("Invalid command history");
        rows.push(...json.events);if(json.events.length<200||json.next<=after)break;after=json.next;
      }
      if(id!==generation)return;
      list.replaceChildren();
      for(const e of rows.slice(-500).reverse()){
        const row=document.createElement("div");row.className="chats-empty";
        const title=document.createElement("strong");title.textContent=e.deviceName+" · "+e.status;
        const body=document.createElement("div");body.textContent=e.text+" — "+e.result;
        const when=document.createElement("small");const date=new Date(e.occurredAt);when.textContent=Number.isNaN(date.getTime())?"":date.toLocaleString();
        row.append(title,body,when);list.append(row);
      }
      note.textContent=(rows.length?"Shared command history":"No shared commands yet")+" · "+status();
    }catch(e){if(id===generation){list.replaceChildren();note.textContent="Core command history unavailable · "+status();}}
  }
  function toggle(){
    const panel=$("device-commands-panel");
    panel.classList.toggle("hidden");$("chats-list").classList.toggle("hidden",!panel.classList.contains("hidden"));
    if(!panel.classList.contains("hidden"))sync();else generation++;
  }
  $("btn-device-commands")?.addEventListener("click",toggle);
  $("btn-device-commands-refresh")?.addEventListener("click",sync);
  window.CortanaCommands={sync,reset(){generation++;$("device-commands-panel")?.classList.add("hidden");$("chats-list")?.classList.remove("hidden");$("device-commands-list")?.replaceChildren();}};
})();
