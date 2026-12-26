export const OWNER_UI_HTML = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OpenClaw Bridge — Owner Console</title>
<style>
:root{color-scheme:dark;font:16px system-ui,sans-serif;background:#10151c;color:#eef3f8}
body{max-width:760px;margin:32px auto;padding:0 18px}
h1{font-size:1.5rem}p{color:#b6c2cf;line-height:1.5}
section{background:#1b2530;border:1px solid #344454;border-radius:12px;padding:16px;margin:16px 0}
input,button{font:inherit;border-radius:8px;padding:10px;border:1px solid #526579}
input{background:#0e151c;color:#fff;width:min(100%,440px);box-sizing:border-box}
button{background:#d9e8f5;color:#14202a;font-weight:650;margin:5px 6px 5px 0}
button.danger{background:#f0c6c6}
.item{border-top:1px solid #344454;padding:12px 0}
small{color:#b6c2cf}#status{white-space:pre-wrap}
</style>
</head>
<body>
<h1>OpenClaw Bridge — Owner Console</h1>
<p>This page is served by the bridge on this device only. Enter the owner token to review and approve pairing requests. The token stays in this page's memory and is not saved.</p>
<section>
<label for="token">Owner token</label><br>
<input id="token" type="password" autocomplete="off" spellcheck="false" placeholder="Paste owner token">
<button id="load">Load pending requests</button>
</section>
<section>
<h2>Pending devices</h2>
<div id="pending"><small>Authenticate to view requests.</small></div>
</section>
<section>
<h2>Registered devices</h2>
<div id="devices"><small>Authenticate to view devices.</small></div>
</section>
<p id="status" role="status" aria-live="polite"></p>
<script>
const tokenInput=document.querySelector("#token");
const pending=document.querySelector("#pending");
const devices=document.querySelector("#devices");
const status=document.querySelector("#status");
async function api(path,method="GET",body){
 const headers={authorization:"Bearer "+tokenInput.value};
 if(body!==undefined)headers["content-type"]="application/json";
 const response=await fetch(path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:"no-store"});
 const data=await response.json().catch(()=>({error:"invalid_server_response"}));
 if(!response.ok)throw new Error(data.error||"Request failed ("+response.status+")");
 return data;
}
function message(text){status.textContent=text}
async function load(){
 pending.replaceChildren();
 const [data,registered]=await Promise.all([api("/v1/pairing/pending"),api("/v1/devices")]);
 if(!data.pending.length){pending.textContent="No pending pairing requests."}
 for(const item of data.pending){
  const row=document.createElement("div");row.className="item";
  const name=document.createElement("strong");name.textContent=item.name;
  const meta=document.createElement("p");meta.textContent="Request "+item.requestId+" · expires "+new Date(item.expiresAt).toLocaleTimeString();
  const approve=document.createElement("button");approve.textContent="Approve device";
  approve.addEventListener("click",async()=>{
   approve.disabled=true;
   try{const result=await api("/v1/pairing/approve","POST",{requestId:item.requestId});message("Approved "+result.device.name+". The requesting device can now claim its credential using its one-time pairing code.");await load()}
   catch(error){approve.disabled=false;message(error.message)}
  });
  const reject=document.createElement("button");reject.className="danger";reject.textContent="Reject";
  reject.addEventListener("click",async()=>{
   reject.disabled=true;
   try{await api("/v1/pairing/reject","POST",{requestId:item.requestId});message("Pairing request rejected.");await load()}
   catch(error){reject.disabled=false;message(error.message)}
  });
  row.append(name,meta,approve,reject);pending.append(row);
 }
 devices.replaceChildren();
 if(!registered.devices.length){devices.textContent="No registered devices.";return}
 for(const device of registered.devices){
  const row=document.createElement("div");row.className="item";
  const name=document.createElement("strong");name.textContent=device.name+" · "+device.status;
  const meta=document.createElement("p");meta.textContent="ID "+device.id+" · added "+device.createdAt;
  row.append(name,meta);
  if(device.status==="active"){
   const revoke=document.createElement("button");revoke.className="danger";revoke.textContent="Revoke access";
   revoke.addEventListener("click",async()=>{
    if(!confirm("Revoke access for "+device.name+"?"))return;
    revoke.disabled=true;
    try{await api("/v1/devices/revoke","POST",{deviceId:device.id});message("Device access revoked.");await load()}
    catch(error){revoke.disabled=false;message(error.message)}
   });
   row.append(revoke);
  }
  devices.append(row);
 }
}
document.querySelector("#load").addEventListener("click",()=>load().catch(error=>message(error.message)));
</script>
</body>
</html>`;
