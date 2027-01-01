/* Local-only checklist storage and panel. No pairing, bridge, or network access. */
(() => {
  const KEY = "cortana_mobile_lists_v1";
  const MAX_LISTS = 50, MAX_ITEMS = 300;
  const $ = id => document.getElementById(id);
  const panel = $("lists-backdrop");
  if (!panel) return;
  const picker = $("lists-picker"), itemsNode = $("lists-items"), detail = $("list-detail");
  const nameForm = $("list-name-form"), nameInput = $("list-name-input");
  const itemForm = $("list-item-form"), itemInput = $("list-item-input");
  const confirmBox = $("lists-confirm"), errorNode = $("lists-error");
  let state, usable = true, nameMode = null, editingItem = null, pendingDelete = null, returnFocus = null;

  const defaultState = () => ({version:1,nextId:3,selectedId:1,lists:[
    {id:1,name:"Shopping",items:[]},{id:2,name:"To-do",items:[]}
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
      if(raw===null)return defaultState();
      const parsed=JSON.parse(raw);
      if(!validState(parsed))throw new Error("invalid list storage");
      return parsed;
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
      mutator(draft);
      if(!validState(draft))throw new Error("invalid list change");
      // Commit storage before exposing the change in the UI. Failed writes retain the prior state.
      localStorage.setItem(KEY,JSON.stringify(draft));
      state=draft;
      error("");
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
    $("btn-close-lists").focus();
  }
  function close() {
    clearConfirm();hideName();editingItem=null;itemInput.value="";panel.classList.add("hidden");returnFocus?.focus?.();
  }
  for(const id of ["btn-landing-lists","btn-schedule-lists"])$(id)?.addEventListener("click",open);
  $("btn-close-lists").addEventListener("click",close);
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
