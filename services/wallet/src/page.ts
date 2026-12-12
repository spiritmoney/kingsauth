// Two plain pages, no framework: the sign-up page and the status page.

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const style = `
body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;color:#1b1b1f}
h1{font-size:1.5rem}h2{font-size:1.15rem;margin-top:2rem}
input,button,select{font:inherit;padding:.5rem .7rem;margin:.25rem 0}
button{cursor:pointer}code,pre{background:#f3f3f6;padding:.15rem .35rem;border-radius:4px;word-break:break-all}
pre{padding:.7rem;white-space:pre-wrap}.card{border:1px solid #d6d6de;border-radius:8px;padding:1rem;margin:1rem 0}
.muted{color:#5d5d68}.error{color:#a40000}[hidden]{display:none}
`;

export function signUpPage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>KingsAuth wallet service</title><style>${style}</style></head><body>
<h1>KingsAuth wallet service</h1>
<p class="muted">Projects, project keys, usage and plans for the wallets in your app. The service never holds keys or funds.</p>
<p id="error" class="error" role="alert" hidden></p>

<section id="signin">
  <h2>Sign up or sign in</h2>
  <p>Give your email and we send a code. No password.</p>
  <form id="email-form"><label>Email <input id="email" type="email" autocomplete="email" required></label> <button>Send the code</button></form>
  <form id="code-form" hidden><label>Code <input id="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required></label> <button>Continue</button></form>
</section>

<section id="account" hidden>
  <h2>Your projects</h2>
  <p class="muted">Signed in as <span id="who"></span> <button id="signout" type="button">Sign out</button></p>
  <div id="projects"></div>
  <form id="new-project"><label>New project <input id="name" maxlength="60" placeholder="My app" required></label> <button>Create</button></form>
  <div id="fresh" class="card" hidden>
    <strong>Your project key</strong>
    <p>This is the only time the whole key is shown. Put it in your server's environment as <code>KINGSAUTH_PROJECT_KEY</code>. Never put it in front-end code.</p>
    <pre id="key"></pre>
  </div>
</section>

<h2>Plans</h2>
<p><strong>Free</strong>: 1,000 wallet transactions a month for each project.<br>
<strong>Pro</strong>: US$29 a month for each project, with 1,000 transactions included, then US$0.005 each. Paymaster sponsorship, fees in tokens and session keys. The price is the same for everyone; pay in US dollars, naira or Espees.</p>

<script>
const $=(id)=>document.getElementById(id);
let token=sessionStorage.getItem("token");
function err(m){const e=$("error");e.textContent=m||"";e.hidden=!m}
async function api(method,path,body){
  const r=await fetch(path,{method,headers:{"content-type":"application/json",...(token?{authorization:"Bearer "+token}:{})},body:body?JSON.stringify(body):undefined});
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(j.error?.message||"Something went wrong.");
  return j;
}
function el(tag,text,attrs){const e=document.createElement(tag);if(text!=null)e.textContent=text;Object.assign(e,attrs||{});return e}
async function load(){
  if(!token){$("signin").hidden=false;$("account").hidden=true;return}
  try{
    const me=await api("GET","/v1/me");$("who").textContent=me.developer.email;
    const {projects}=await api("GET","/v1/projects");
    const box=$("projects");box.replaceChildren();
    for(const p of projects){
      const c=el("div",null,{className:"card"});
      c.append(el("strong",p.name)," ",el("span","("+p.plan+")",{className:"muted"}),el("br"),
        el("span","Project key starts "+p.keyPrefix+"...",{className:"muted"}),el("br"),
        "This month: "+p.usage.count+" of "+p.usage.included+" transactions"+(p.usage.overageCents?", beyond the plan US$"+(p.usage.overageCents/100).toFixed(2):""),el("br"));
      const sel=el("select");for(const [v,t] of [["usd","US dollars"],["ngn","Naira"],["espees","Espees"]])sel.append(el("option",t,{value:v}));
      const up=el("button","Upgrade to Pro",{type:"button"});
      up.onclick=async()=>{try{const r=await api("POST","/v1/projects/"+p.id+"/plan",{plan:"pro",provider:sel.value});err("");alert("Pay "+(r.payment.amountMinor/100).toFixed(2)+" "+r.payment.currency.toUpperCase()+" at "+r.payment.url)}catch(e){err(e.message)}};
      const rot=el("button","New key",{type:"button"});
      rot.onclick=async()=>{if(!confirm("The old key stops working. Continue?"))return;try{const r=await api("POST","/v1/projects/"+p.id+"/rotate-key");$("key").textContent=r.apiKey;$("fresh").hidden=false;err("")}catch(e){err(e.message)}};
      c.append(p.plan==="pro"?"":sel," ",p.plan==="pro"?"":up," ",rot);box.append(c);
    }
    $("signin").hidden=true;$("account").hidden=false;
  }catch(e){token=null;sessionStorage.removeItem("token");err(e.message);$("signin").hidden=false;$("account").hidden=true}
}
$("email-form").onsubmit=async(e)=>{e.preventDefault();try{await api("POST","/v1/signup",{email:$("email").value});err("");$("code-form").hidden=false;$("code").focus()}catch(x){err(x.message)}};
$("code-form").onsubmit=async(e)=>{e.preventDefault();try{const r=await api("POST","/v1/login",{email:$("email").value,code:$("code").value});token=r.token;sessionStorage.setItem("token",token);err("");load()}catch(x){err(x.message)}};
$("new-project").onsubmit=async(e)=>{e.preventDefault();try{const r=await api("POST","/v1/projects",{name:$("name").value});$("name").value="";$("key").textContent=r.apiKey;$("fresh").hidden=false;err("");load()}catch(x){err(x.message)}};
$("signout").onclick=()=>{token=null;sessionStorage.removeItem("token");load()};
load();
</script></body></html>`;
}

export function statusPage(i: { ok: boolean; store: string; version: string; region: string; signer: string; killSwitch: boolean }): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>KingsAuth wallet service status</title><style>${style}</style></head><body>
<h1>Wallet service status</h1>
<p><strong>${i.ok ? "Working" : "Not working"}</strong></p>
<ul>
<li>Database: ${esc(i.store)}</li>
<li>Region: ${esc(i.region)}</li>
<li>Version: ${esc(i.version)}</li>
<li>Entitlement key: ${esc(i.signer)}${i.signer === "dev" ? " (development key: not for production)" : ""}</li>
<li>Kill switch: ${i.killSwitch ? "ON: new sign-ups and projects are paused and Pro features are off" : "off"}</li>
</ul>
<p class="muted">Wallets keep sending while this service is down. Only new Pro entitlements and usage reports wait.</p>
</body></html>`;
}
