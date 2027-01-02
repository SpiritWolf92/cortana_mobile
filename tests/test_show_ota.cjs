const assert=require("node:assert/strict");
const fs=require("node:fs");
const {JSDOM}=require("jsdom");
const current=JSON.parse(fs.readFileSync("package.json","utf8")).version;
const parts=current.split(".").map(Number), next=(n)=>[parts[0],parts[1],parts[2]+n].join(".");
const ui=fs.readFileSync("www/index.html","utf8"), src=fs.readFileSync("www/js/updater.js","utf8");
(async()=>{
 const dom=new JSDOM(ui,{url:"http://localhost",runScripts:"outside-only"});
 const w=dom.window,d=w.document;
 let installed=[], requests=[];
 const hash="c".repeat(64), asset="Cortana-Show.apk";
 function release(version,patch={}){
   const tag="show-v"+version;
   return {draft:false,prerelease:true,tag_name:tag,assets:[{name:asset,state:"uploaded",digest:"sha256:"+hash,size:12345,browser_download_url:"https://github.com/SpiritWolf92/cortana_mobile/releases/download/"+tag+"/"+asset}],...patch};
 }
 let releases=[
   release("0.3.99",{tag_name:"v0.3.99",prerelease:false}),
   release("0.3.99",{prerelease:false}),
   release("0.3.98",{draft:true}),
   release("0.3.97",{assets:[]}),
   release("0.3.10"),
   release("0.3.9"),
   release(next(1)),
   release(next(2))
 ];
 releases.push({...release("0.3.90"),assets:[{...release("0.3.90").assets[0],digest:"sha256:broken"}]});
 releases.push({...release("0.3.91"),assets:[{...release("0.3.91").assets[0],browser_download_url:"https://evil.example/Cortana-Show.apk"}]});
 releases.push({...release("0.3.92"),assets:[{...release("0.3.92").assets[0],name:"Cortana-Mobile.apk"}]});
 releases.push({...release("0.3.93"),assets:[...release("0.3.93").assets,...release("0.3.93").assets]});
 releases.push({...release("0.3.94"),assets:[{...release("0.3.94").assets[0],size:0}]});
 releases.push(release("0.3.9999"));releases.push(release("0.3.012"));
 w.fetch=async(url,opts)=>{
   requests.push(url);assert(!url.includes("/latest"));assert.equal(opts.redirect,"error");assert.equal(opts.credentials,"omit");
   return {ok:true,json:async()=>releases};
 };
 w.CortanaWidget={installShowUpdate:(...args)=>installed.push(args),getShowUpdateStatus:()=>"Verified update. Confirm installation"};
 w.eval(src);await new Promise(r=>w.setTimeout(r,0));
 let result=await w.CortanaUpdater.checkForUpdates({manual:true});
 assert.equal(result.tag,"show-v"+next(2));
 assert.equal(d.getElementById("update-download-link").textContent,"Install verified Show update");
 d.getElementById("update-download-link").click();
 assert.deepEqual(installed,[[next(2),hash,12345]]);
 assert.equal(requests[0],"https://api.github.com/repos/SpiritWolf92/cortana_mobile/releases?per_page=100&page=1");
 releases=[release("0.3.10"),release("0.3.9")];
 result=await w.CortanaUpdater.checkForUpdates({manual:true});assert.equal(result.updateAvailable,false);
 d.getElementById("update-download-link").click();assert.equal(installed.length,1);
 w.fetch=async()=>({ok:false,status:404});assert.equal(await w.CortanaUpdater.checkForUpdates({manual:true}),null);
 assert.match(d.getElementById("meta-update-status").textContent,/404/);
 dom.window.close();
 console.log("SHOW OTA CORPUS PASSED: strict tags/channel, exact asset/digest/size, no downgrade, native installer path, offline feedback");
})().catch(e=>{console.error(e);process.exit(1)});

