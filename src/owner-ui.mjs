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
input,button,select{font:inherit;border-radius:8px;padding:10px;border:1px solid #526579}
input,select{background:#0e151c;color:#fff;width:min(100%,440px);box-sizing:border-box}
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
<section>
<h2>Device memory permissions</h2>
<p>Grant one exact memory scope to an active device. Model-context access is a separate opt-in and stays off unless selected.</p>
<label for="memory-device">Active device</label><br>
<select id="memory-device"></select><br><br>
<label for="memory-owner">Owner ID</label><br>
<input id="memory-owner" autocomplete="off" placeholder="Exact owner ID"><br><br>
<label for="memory-type">Subject type</label><br>
<select id="memory-type">
<option value="person">Person</option><option value="project">Project</option><option value="business">Business</option><option value="owner">Owner</option>
</select><br><br>
<label for="memory-subject">Subject ID</label><br>
<input id="memory-subject" autocomplete="off" placeholder="Exact subject ID"><br><br>
<label for="memory-namespace">Namespace</label><br>
<input id="memory-namespace" autocomplete="off" placeholder="Exact namespace"><br><br>
<label><input id="memory-context" type="checkbox" style="width:auto"> Also allow this scope in OpenClaw model context</label><br>
<button id="grant-memory">Grant / update memory access</button>
<div id="memory-grants"><small>Authenticate to view memory grants.</small></div>
<h3>Permission audit history</h3>
<div id="memory-audit"><small>Authenticate to view permission audit.</small></div>
</section>
<p id="status" role="status" aria-live="polite"></p>
<script>
const tokenInput=document.querySelector("#token");
const pending=document.querySelector("#pending");
const devices=document.querySelector("#devices");
const memoryDevice=document.querySelector("#memory-device");
const memoryGrants=document.querySelector("#memory-grants");
const memoryAudit=document.querySelector("#memory-audit");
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
 memoryDevice.replaceChildren();
 const activeDevices=registered.devices.filter(device=>device.status==="active");
 for(const device of activeDevices){
  const option=document.createElement("option");option.value=device.id;option.textContent=device.name+" · "+device.id;memoryDevice.append(option);
 }
 if(!registered.devices.length){devices.textContent="No registered devices."}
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
 memoryGrants.replaceChildren();
 try{
  const data=await api("/v1/memory/grants");
  if(!data.grants.length){memoryGrants.textContent="No memory grants."}
  for(const grant of data.grants){
   const row=document.createElement("div");row.className="item";
   const name=document.createElement("strong");name.textContent=grant.deviceId;
   const meta=document.createElement("p");
   meta.textContent=grant.scope.subjectType+"/"+grant.scope.subjectId+" · "+grant.scope.namespace+" · model context "+(grant.allowModelContext?"enabled":"off");
   const revoke=document.createElement("button");revoke.className="danger";revoke.textContent="Revoke memory access";
   revoke.addEventListener("click",async()=>{
    if(!confirm("Revoke memory access for "+grant.deviceId+"?"))return;
    revoke.disabled=true;
    try{await api("/v1/memory/revoke","POST",{deviceId:grant.deviceId});message("Memory access revoked.");await load()}
    catch(error){revoke.disabled=false;message(error.message)}
   });
   row.append(name,meta,revoke);memoryGrants.append(row);
  }
 }catch(error){
  memoryGrants.textContent=error.message==="memory_grants_not_configured"?"Encrypted memory integration is not configured.":error.message;
 }
 memoryAudit.replaceChildren();
 try{
  const data=await api("/v1/memory/audit");
  if(!data.events.length){memoryAudit.textContent="No permission changes recorded."}
  for(const event of [...data.events].reverse()){
   const row=document.createElement("div");row.className="item";
   const title=document.createElement("strong");title.textContent=event.action.toUpperCase()+" · "+event.deviceId;
   const detail=document.createElement("p");
   detail.textContent=event.scope.subjectType+"/"+event.scope.subjectId+" · "+event.scope.namespace+" · model context "+(event.allowModelContext?"enabled":"off")+" · "+event.createdAt;
   row.append(title,detail);memoryAudit.append(row);
  }
 }catch(error){memoryAudit.textContent=error.message}
}
document.querySelector("#grant-memory").addEventListener("click",async()=>{
 const deviceId=memoryDevice.value;
 const scope={
  ownerId:document.querySelector("#memory-owner").value.trim(),
  subjectType:document.querySelector("#memory-type").value,
  subjectId:document.querySelector("#memory-subject").value.trim(),
  namespace:document.querySelector("#memory-namespace").value.trim()
 };
 const allowModelContext=document.querySelector("#memory-context").checked;
 if(!deviceId||!scope.ownerId||!scope.subjectId||!scope.namespace){message("Select an active device and enter every exact scope field.");return}
 if(!confirm("Grant this exact memory scope to "+deviceId+"? Model-context access: "+(allowModelContext?"ON":"OFF")+". This replaces any existing grant for the device."))return;
 const button=document.querySelector("#grant-memory");button.disabled=true;
 try{await api("/v1/memory/grant","POST",{deviceId,scope,allowModelContext});message("Exact memory scope granted.");await load()}
 catch(error){message(error.message)}
 finally{button.disabled=false}
});
document.querySelector("#load").addEventListener("click",()=>load().catch(error=>message(error.message)));
</script>
</body>
</html>`;
