// Cortana Show has its own prerelease channel; never query Mobile /releases/latest.
(function () {
  "use strict";
  const APP_VERSION = "0.3.12";
  const SHOW_VERSION = APP_VERSION + "-show";
  const GITHUB_REPO = "SpiritWolf92/cortana_mobile";
  const RELEASES = "https://api.github.com/repos/" + GITHUB_REPO + "/releases";
  const ASSET = "Cortana-Show.apk";
  const DISMISS = "cortana_show_dismissed_tag";
  let candidate = null, poll = null, checking = false;
  const el = id => document.getElementById(id);
  const setStatus = msg => { if (el("meta-update-status")) el("meta-update-status").textContent = msg; };
  function code(raw) {
    if (!/^(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})$/.test(raw || "")) return null;
    const v = raw.split(".").map(Number);
    return v[0]*1000000 + v[1]*1000 + v[2];
  }
  function selectRelease(releases) {
    const out = [];
    for (const r of releases) {
      if (!r || r.draft !== false || r.prerelease !== true || typeof r.tag_name !== "string" || !r.tag_name.startsWith("show-v")) continue;
      const v = r.tag_name.slice(6), n = code(v);
      if (n === null || n <= code(APP_VERSION)) continue;
      const assets = Array.isArray(r.assets) ? r.assets.filter(a => a && a.name === ASSET) : [];
      if (assets.length !== 1) continue;
      const a = assets[0];
      const url = "https://github.com/" + GITHUB_REPO + "/releases/download/" + r.tag_name + "/" + ASSET;
      if (a.browser_download_url !== url || a.state !== "uploaded" || !Number.isSafeInteger(a.size) || a.size <= 0 || a.size > 512*1024*1024 || !/^sha256:[a-f0-9]{64}$/.test(a.digest || "")) continue;
      out.push({version: v, tag: r.tag_name, digest: a.digest.slice(7), size: a.size, code: n});
    }
    return out.sort((a,b) => b.code-a.code)[0] || null;
  }
  function banner(show) {
    const b = el("update-banner");
    if (b) b.classList.toggle("hidden", !show);
  }
  async function checkForUpdates({manual=false}={}) {
    if (checking) return null;
    checking=true;
    candidate=null;
    banner(false);
    if (manual) setStatus("Checking Show updates...");
    try {
      const releases=[];
      // Public repository; no credentials or Core tokens sent to GitHub.
      for (let page=1;page<=5;page++) {
        const res = await fetch(RELEASES+"?per_page=100&page="+page, {headers:{Accept:"application/vnd.github+json"},cache:"no-store",redirect:"error",credentials:"omit"});
        if (!res.ok) throw Error("GitHub HTTP "+res.status);
        const items=await res.json();
        if (!Array.isArray(items)) throw Error("Invalid Show release feed");
        releases.push(...items);
        if (items.length<100) break;
      }
      candidate=selectRelease(releases);
      if (!candidate) { setStatus("No newer verified Show release (v"+SHOW_VERSION+")"); return {updateAvailable:false}; }
      if (el("update-banner-text")) el("update-banner-text").textContent="SHOW UPDATE // "+candidate.tag;
      if (manual || localStorage.getItem(DISMISS)!==candidate.tag) banner(true);
      setStatus("Show "+candidate.tag+" available");
      return {updateAvailable:true,tag:candidate.tag};
    } catch(e) { if(manual) setStatus("Show update check failed: "+e.message); return null; }
    finally { checking=false; }
  }
  function install(event) {
    event.preventDefault();
    if (!candidate) return;
    const native=window.CortanaWidget;
    if (!native || typeof native.installShowUpdate!=="function") { setStatus("Android verified installer unavailable"); return; }
    try {
      native.installShowUpdate(candidate.version,candidate.digest,candidate.size);
      setStatus(native.getShowUpdateStatus());
      if(poll) clearInterval(poll);
      poll=setInterval(()=>{const s=native.getShowUpdateStatus();setStatus(s);
        if (!/Downloading|Verifying/.test(s)) { clearInterval(poll); poll=null; }
      },500);
    } catch (_) { setStatus("Android verified installer failed"); }
  }
  function init() {
    if (el("meta-app-version")) el("meta-app-version").textContent="v"+SHOW_VERSION;
    if (el("btn-check-updates")) el("btn-check-updates").addEventListener("click",()=>checkForUpdates({manual:true}));
    if (el("update-download-link")) { el("update-download-link").textContent="Install verified Show update"; el("update-download-link").removeAttribute("target"); el("update-download-link").addEventListener("click",install); }
    if (el("btn-dismiss-update")) el("btn-dismiss-update").addEventListener("click",()=>{if(candidate)localStorage.setItem(DISMISS,candidate.tag);banner(false);});
    setTimeout(()=>checkForUpdates(),1500);
  }
  window.CortanaUpdater={version:SHOW_VERSION,repo:GITHUB_REPO,showStandalone:true,checkForUpdates};
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",init); else init();
})();
