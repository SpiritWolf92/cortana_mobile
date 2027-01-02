/* Authenticated private Core ecosystem transports. No background request before pairing/online. */
(() => {
  const ID_KEY="cortana_ecosystem_device_id_v1";
  let connection=()=>null;
  const randomId=()=>{const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");};
  function deviceId(){let id=localStorage.getItem(ID_KEY);if(!/^[a-f0-9]{32}$/.test(id||"")){id=randomId();localStorage.setItem(ID_KEY,id);}return id;}
  function connected(){const c=connection();return c&&c.online&&c.url&&c.token?c:null;}
  async function request(path,{method="GET",body,allowConflict=false}={}){
    const c=connected();if(!c)throw new Error("Core offline");
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);
    const headers={Authorization:"Bearer "+c.token};if(body!==undefined)headers["Content-Type"]="application/json";
    try {
      const res=await fetch(c.url.replace(/\/+$/,"")+path,{method,headers,redirect:"error",signal:controller.signal,body:body===undefined?undefined:JSON.stringify(body)});
      const live=connected();if(!live||live.url!==c.url||live.token!==c.token)throw new Error("Core pairing changed");
      if(!res.ok&&!(allowConflict&&res.status===409))throw new Error("Core HTTP "+res.status);
      const json=await res.json();
      const after=connected();if(!after||after.url!==c.url||after.token!==c.token)throw new Error("Core pairing changed");
      return {status:res.status,json};
    } finally {clearTimeout(timeout);}
  }
  window.CortanaEcosystem={configure(fn){connection=fn;},connected,randomId,deviceId,request};
})();