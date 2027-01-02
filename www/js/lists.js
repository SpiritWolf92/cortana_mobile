/* Local-first checklist panel with explicit, authenticated Core sync. */
(() => {
  const KEY = "cortana_mobile_lists_v1";
  const MAX_LISTS = 50, MAX_ITEMS = 300;
  const $ = id => document?.getElementById(id);
  const panel = $("lists-backdrop");
  if (!panel) return;
  const picker = $("lists-picker"), itemsNode = $("lists-items"), detail = $("list-detail");
  const nameForm = $("list-name-form"), nameInput = $("list-name-input");
  const itemForm = $("list-item-form"), itemInput = $("list-item-input");
  const confirmBox = $("lists-confirm"), errorNode = $("lists-error");
  let state, usable = true, nameMode = null, editingItem = null, pendingDelete = null, returnFocus = null;
  let syncing=false, syncQueued=false;
  const eco=()=>window.CortanaEcosystem;
  const sharedId=()=>eco()?.randomId?.() || (()=>{const b=new Uint8Array(16);crypto.getRandomValues(b);return Array.from(b,x=>x.toString(16).padStart(2,"0")).join("");})();
  const jsonCopy=x=>JSON.parse(JSON.stringify(x));
  function normalizeShared(draft){
    for(const list of draft.lists){
      if(!list.sharedId)list.sharedId=list.id===1?"default-shopping":list.id===2?"default-todo":sharedId();
      for(const item of list.items)if(!item.sharedId)item.sharedId=sharedId();
    }
    if(!draft.sync){
      const pristine=draft.lists.length===2&&draft.lists[0].id===1&&draft.lists[0].name==="Shopping"&&!draft.lists[0].items.length&&draft.lists[1].id===2&&draft.lists[1].name==="To-do"&&!draft.lists[1].items.length;
      draft.sync={url:"",revision:null,dirty:!pristine,pending:null,conflict:null};
    }
    return draft;
  }
  function outbound(draft){return draft.lists.map(l=>({id:l.sharedId,name:l.name,items:l.items.map(i=>({id:i.sharedId,text:i.text,checked:i.checked}))}));}
  const sameContent=(a,b)=>JSON.stringify(outbound(a))===JSON.stringify(outbound(b));
  function status(message){const n=$("lists-sync-status");if(n)n.textContent=message;}
  function showConflict(on){$("lists-sync-conflict")?.classList.toggle("hidden",!on);}
  function currentState(){if(!state){usable=true;state=read();}return state;}
  function writeSync(draft){
    try{if(!validState(draft))throw Error("Invalid cache");localStorage.setItem(KEY,JSON.stringify(draft));state=draft;return true;}
    catch(_){error("Could not save lists or sync state. Previous data preserved.");return false;}
  }
  function validateSnapshot(s){
    if(!s||s.v!==1||!Number.isSafeInteger(s.revision)||s.revision<0||!Array.isArray(s.lists)||s.lists.length>MAX_LISTS)throw Error("Invalid Core lists");
    const ids=new Set(),idOk=id=>typeof id==="string"&&/^[A-Za-z0-9_-]{1,100}$/.test(id)&&!ids.has(id)&&!!ids.add(id);
    for(const l of s.lists){if(!l||!idOk(l.id)||!validText(l.name,80)||!Array.isArray(l.items)||l.items.length>MAX_ITEMS)throw Error("Invalid Core list");for(const i of l.items)if(!i||!idOk(i.id)||!validText(i.text,200)||typeof i.checked!=="boolean")throw Error("Invalid Core item");}
    return s;
  }
  function adopt(draft,mapped){
    const previous=draft.lists.find(l=>l.id===draft.selectedId)?.sharedId;
    const oldIds=new Map(draft.lists.flatMap(l=>[[l.sharedId,l.id],...l.items.map(i=>[i.sharedId,i.id])]));
    const assign=id=>oldIds.get(id)||newId(draft);
    draft.lists=mapped.map(l=>({id:assign(l.id),sharedId:l.id,name:l.name,items:l.items.map(i=>({id:assign(i.id),sharedId:i.id,text:i.text,checked:i.checked}))}));
    draft.selectedId=draft.lists.find(l=>l.sharedId===previous)?.id??draft.lists[0]?.id??null;
  }
  function showFresh(){showConflict(Boolean(state?.sync?.conflict));if(!panel.classList.contains("hidden")&&!nameMode&&editingItem===null&&!pendingDelete)render();}
  function recordConflict(remote){const d=jsonCopy(state);d.sync.conflict=remote;d.sync.pending=null;d.sync.dirty=true;if(writeSync(d)){status("Conflict: local edits retained");showFresh();}}
  async function sync(){
    if(!eco()?.connected?.()){if(state?.sync?.dirty)status("Offline · changes queued");return;}
    if(syncing){syncQueued=true;return;}
    syncing=true;
    try{
      currentState();if(!usable)return;
      let d=normalizeShared(jsonCopy(state));const url=eco().connected().url;
      if(d.sync.url!==url){d.sync={url,revision:null,dirty:d.sync.dirty||d.sync.revision!==null,pending:null,conflict:null};}
      if(!writeSync(d))return;
      if(state.sync.conflict){status("Conflict: local edits retained");showFresh();return;}
      if(state.sync.revision===null||!state.sync.dirty&&!state.sync.pending){
        status("Syncing with Core…");const {json}=await eco().request("/api/shared-lists");const remote=validateSnapshot(json);
        if(!state.sync.dirty&&!state.sync.pending){d=jsonCopy(state);adopt(d,remote.lists);d.sync={url,revision:remote.revision,dirty:false,pending:null,conflict:null};if(writeSync(d)){status("Shared with Core");showFresh();}return;}
        if(state.sync.revision===null){if(remote.revision!==0){recordConflict(remote);return;}d=jsonCopy(state);d.sync.revision=0;if(!writeSync(d))return;}
      }
      if(!state.sync.dirty&&!state.sync.pending)return;
      if(!state.sync.pending){
        d=jsonCopy(state);d.sync.pending={operationId:sharedId(),baseRevision:d.sync.revision,lists:outbound(d)};if(!writeSync(d))return;
      }
      const pending=jsonCopy(state.sync.pending);
      status("Syncing local edits…");
      const result=await eco().request("/api/shared-lists",{method:"POST",allowConflict:true,body:{v:1,deviceId:eco().deviceId(),...pending}});
      const remote=validateSnapshot(result.json);
      if(result.status===409){recordConflict(remote);return;}
      d=jsonCopy(state);const unchanged=JSON.stringify(outbound(d))===JSON.stringify(pending.lists);
      d.sync={url,revision:remote.revision,dirty:!unchanged,pending:null,conflict:null};
      if(unchanged)adopt(d,remote.lists);
      if(writeSync(d)){status(unchanged?"Shared with Core":"Local edits queued");showFresh();if(!unchanged)syncQueued=true;}
    }catch(_){status("Core unavailable · local cache retained");}
    finally{syncing=false;if(syncQueued){syncQueued=false;Promise.resolve().then(sync);}}
  }
  function mergeCopies(local, remote){
    const result=jsonCopy(remote), allIds=new Set(result.flatMap(l=>[l.id,...l.items.map(i=>i.id)]));
    function unique(){let id=sharedId();while(allIds.has(id))id=sharedId();allIds.add(id);return id;}
    for(const l of local){
      let other=result.find(r=>r.id===l.id);
      if(!other){const copy=jsonCopy(l);if(allIds.has(copy.id))copy.id=unique();else allIds.add(copy.id);for(const i of copy.items){if(allIds.has(i.id))i.id=unique();else allIds.add(i.id);}result.push(copy);continue;}
      if(other.name!==l.name){const copy=jsonCopy(l);copy.id=unique();copy.name=(copy.name.slice(0,67)+" (local copy)");copy.items.forEach(i=>i.id=unique());result.push(copy);continue;}
      for(const i of l.items){const ri=other.items.find(x=>x.id===i.id);if(!ri){const copy=jsonCopy(i);if(allIds.has(copy.id))copy.id=unique();else allIds.add(copy.id);other.items.push(copy);}else if(ri.text!==i.text||ri.checked!==i.checked){other.items.push({id:unique(),text:i.text,checked:i.checked});}}
    }
    return validateSnapshot({v:1,revision:0,lists:result}).lists;
  }
  function resolveConflict(merge){
    currentState();const conflict=state.sync?.conflict;if(!conflict)return;
    if(!merge&&!window.confirm("Use Core lists and discard the unsynced local copy?"))return;
    try{const d=jsonCopy(state);const merged=merge?mergeCopies(outbound(d),conflict.lists):conflict.lists;adopt(d,merged);d.sync={url:state.sync.url,revision:conflict.revision,dirty:merge,pending:null,conflict:null};if(writeSync(d)){showFresh();sync();}}
    catch(_){error("Could not merge these lists within storage limits. Both copies remain safe.");}
  }
  window.CortanaLists={sync,mergeCopies};


  const defaultState = () => ({version:1,nextId:3,selectedId:1,lists:[
    {id:1,sharedId:"default-shopping",name:"Shopping",items:[]},{id:2,sharedId:"default-todo",name:"To-do",items:[]}
  ]});
  const validText = (value,limit) => typeof value === "string" && value.trim().length > 0 && value.length <= limit;
  function validState(value) {
    if(!value || value.version!==1 || !Number.isSafeInteger(value.nextId) || value.nextId<1 || !Array.isArray(value.lists) || value.lists.length>MAX_LISTS) return false;
    const ids=new Set();
    const validId=id=>{if(!Number.isSafeInteger(id)||id<1||id>=value.nextId||ids.has(id))return false;ids.add(id);return true;};
    for(const list of value.lists){
      if(!list||!validId(list.id)||!validText(list.name,80)||!Array.isArray(list.items)||list.items.length>MAX_ITEMS)return false;
      for(const item of list.items){if(!item||!validId(item.id)||!validText(item.text,200)||typeof item.checked!=="boolean")return false;}
    }
    return value.selectedId===null ? value.lists.length===0 : value.lists.some(list=>list.id===value.selectedId);
  }
  function error(message) {errorNode.textContent=message||"";errorNode.classList.toggle("hidden",!message);}
  function read() {
    try {
      const raw=localStorage.getItem(KEY);
      if(raw===null)return normalizeShared(defaultState());
      const parsed=JSON.parse(raw);
      if(!validState(parsed))throw new Error("invalid list storage");
      return normalizeShared(parsed);
    } catch (_) {
      usable=false;
      error("Saved lists could not be read. Changes are disabled to protect your data.");
      return {version:1,nextId:1,selectedId:null,lists:[]};
    }
  }
  const selected = () => state.lists.find(list=>list.id===state.selectedId);
  const newId = draft => {
    if(!Number.isSafeInteger(draft.nextId+1))throw new Error("list identifier limit");
    return draft.nextId++;
  };
  function save(mutator) {
    if(!usable)return false;
    try {
      const draft=JSON.parse(JSON.stringify(state));
      mutator(draft);normalizeShared(draft);
      if(!sameContent(draft,state))draft.sync.dirty=true;
      if(!validState(draft))throw new Error("invalid list change");
      // Commit storage before exposing the change in the UI. Failed writes retain the prior state.
      localStorage.setItem(KEY,JSON.stringify(draft));
      state=draft;
      error("");
      if(draft.sync.dirty)Promise.resolve().then(sync);
      return true;
    } catch (_) {
      error("Could not save the change on this phone. Your previous lists are unchanged.");
      return false;
    }
  }
  function button(label,fn,aria,labelClass="unsc-btn unsc-btn-sm") {
    const b=document.createElement("button");b.type="button";b.className=labelClass;b.textContent=label;
    if(aria)b.setAttribute("aria-label",aria);
    b.addEventListener("click",fn);return b;
  }
  function clearConfirm() {pendingDelete=null;confirmBox.classList.add("hidden");}
  function requestDelete(kind,listId,itemId,text) {
    hideName();editingItem=null;render();
    pendingDelete={kind,listId,itemId};
    $("lists-confirm-text").textContent=kind==="list"?`Delete “${text}” and all its items?`:`Delete “${text}”?`;
    confirmBox.classList.remove("hidden");
    $("btn-cancel-lists-delete").focus();
    confirmBox.scrollIntoView?.({block:"nearest"});
  }
  function confirmDelete() {
    if(!pendingDelete)return;
    const {kind,listId,itemId}=pendingDelete;
    const ok=save(draft=>{
      const list=draft.lists.find(row=>row.id===listId);
      if(!list)throw new Error("list missing");
      if(kind==="list"){
        const index=draft.lists.findIndex(row=>row.id===listId);
        draft.lists.splice(index,1);
        if(draft.selectedId===listId)draft.selectedId=draft.lists[Math.min(index,draft.lists.length-1)]?.id??null;
      }else list.items=list.items.filter(item=>item.id!==itemId);
    });
    if(ok){clearConfirm();render();picker.focus();}
  }
  function hideName() {nameMode=null;nameForm.classList.add("hidden");nameInput.value="";}
  function openName(mode) {
    clearConfirm();editingItem=null;render();nameMode=mode;
    $("list-name-label").textContent=mode==="rename"?"Rename list":"New list name";
    nameInput.value=mode==="rename"?(selected()?.name??""):"";
    nameForm.classList.remove("hidden");nameInput.focus();nameInput.select();
  }
  function renderItem(list,item) {
    const row=document.createElement("article");row.className="lists-item"+(item.checked?" completed":"");
    if(editingItem===item.id){
      const form=document.createElement("form");form.className="lists-item-editor";form.autocomplete="off";
      const input=document.createElement("input");input.type="text";input.className="unsc-input";input.required=true;input.maxLength=200;input.value=item.text;input.setAttribute("aria-label","Edit item text");
      const buttons=document.createElement("div");buttons.className="lists-actions";
      const apply=document.createElement("button");apply.type="submit";apply.className="unsc-btn unsc-btn-primary";apply.textContent="Save";
      buttons.append(apply,button("Cancel",()=>{editingItem=null;render();}));form.append(input,buttons);
      form.addEventListener("submit",event=>{
        event.preventDefault();const text=input.value.trim();if(!validText(text,200)){error("Enter a checklist item.");return;}
        if(save(draft=>{draft.lists.find(l=>l.id===list.id).items.find(i=>i.id===item.id).text=text;})){editingItem=null;render();}
      });row.append(form);return row;
    }
    const label=document.createElement("label");label.className="lists-item-label";
    const check=document.createElement("input");check.type="checkbox";check.checked=item.checked;check.setAttribute("aria-label",item.text);
    const caption=document.createElement("span");caption.textContent=item.text;label.append(check,caption);
    check.addEventListener("change",()=>{
      if(save(draft=>{draft.lists.find(l=>l.id===list.id).items.find(i=>i.id===item.id).checked=check.checked;}))render();
      else check.checked=item.checked;
    });
    const tools=document.createElement("div");tools.className="lists-item-tools";
    tools.append(button("Edit",()=>{clearConfirm();hideName();editingItem=item.id;render();itemsNode.querySelector('.lists-item-editor input')?.focus();},`Edit ${item.text}`),button("Remove",()=>requestDelete("item",list.id,item.id,item.text),`Remove ${item.text}`));
    row.append(label,tools);return row;
  }
  function render() {
    picker.replaceChildren();
    for(const list of state.lists){const option=document.createElement("option");option.value=String(list.id);option.textContent=list.name;picker.append(option);}
    const list=selected();
    if(list)picker.value=String(list.id);
    picker.disabled=!usable||!list;
    $("btn-new-list").disabled=!usable||state.lists.length>=MAX_LISTS;
    $("list-manage").classList.toggle("hidden",!list);
    detail.classList.toggle("hidden",!list);
    $("lists-empty").classList.toggle("hidden",!!list||!usable);
    itemsNode.replaceChildren();
    if(!list)return;
    $("list-progress").textContent=`${list.items.filter(item=>item.checked).length} / ${list.items.length} complete`;
    $("btn-add-list-item").disabled=list.items.length>=MAX_ITEMS;
    itemInput.disabled=list.items.length>=MAX_ITEMS;
    if(!list.items.length){const blank=document.createElement("p");blank.className="lists-empty";blank.textContent="No items yet. Add your first item above.";itemsNode.append(blank);}
    else for(const item of list.items)itemsNode.append(renderItem(list,item));
  }
  function open(event) {
    returnFocus=event?.currentTarget||document.activeElement;
    usable=true;error("");state=read();hideName();clearConfirm();editingItem=null;itemInput.value="";render();panel.classList.remove("hidden");
    $("btn-close-lists").focus();showConflict(Boolean(state.sync?.conflict));sync();
  }
  function close() {
    clearConfirm();hideName();editingItem=null;itemInput.value="";panel.classList.add("hidden");returnFocus?.focus?.();
  }
  $("btn-schedule-lists")?.addEventListener("click",open);
  $("btn-close-lists").addEventListener("click",close);
  $("btn-lists-merge")?.addEventListener("click",()=>resolveConflict(true));
  $("btn-lists-use-core")?.addEventListener("click",()=>resolveConflict(false));
  // Lists is topmost, including when opened from Schedule. Preserve the original Android back behavior below it.
  const previousBack=window.CortanaBackHandler;
  window.CortanaBackHandler=function(){
    if(!panel.classList.contains("hidden")){
      if(pendingDelete)clearConfirm();else if(nameMode)hideName();else if(editingItem!==null){editingItem=null;render();}else close();
      return true;
    }
    return typeof previousBack==="function"?previousBack():false;
  };
  picker.addEventListener("change",()=>{
    clearConfirm();hideName();editingItem=null;itemInput.value="";
    const id=Number(picker.value);
    if(state.lists.some(list=>list.id===id))save(draft=>{draft.selectedId=id;});
    render();
  });
  $("btn-new-list").addEventListener("click",()=>openName("new"));
  $("btn-rename-list").addEventListener("click",()=>openName("rename"));
  $("btn-delete-list").addEventListener("click",()=>{const list=selected();if(list)requestDelete("list",list.id,null,list.name);});
  $("btn-cancel-list-name").addEventListener("click",hideName);
  $("btn-confirm-lists-delete").addEventListener("click",confirmDelete);
  $("btn-cancel-lists-delete").addEventListener("click",clearConfirm);
  nameForm.addEventListener("submit",event=>{
    event.preventDefault();const name=nameInput.value.trim();if(!validText(name,80)){error("Enter a list name.");return;}
    if(nameMode!=="new"&&nameMode!=="rename")return;
    if(save(draft=>{
      if(nameMode==="new"){if(draft.lists.length>=MAX_LISTS)throw new Error("too many lists");const id=newId(draft);draft.lists.push({id,name,items:[]});draft.selectedId=id;}
      else draft.lists.find(list=>list.id===draft.selectedId).name=name;
    })){hideName();itemInput.value="";render();itemInput.focus();}
  });
  itemForm.addEventListener("submit",event=>{
    event.preventDefault();const text=itemInput.value.trim();if(!validText(text,200)){error("Enter a checklist item.");return;}
    clearConfirm();editingItem=null;
    if(save(draft=>{const list=draft.lists.find(row=>row.id===draft.selectedId);if(!list||list.items.length>=MAX_ITEMS)throw new Error("too many items");list.items.push({id:newId(draft),text,checked:false});})){itemInput.value="";render();itemInput.focus();}
  });
})();
