// The dashboard screens. Plain JavaScript, no build step. Text goes in with
// textContent only, never as HTML.
const $main = document.getElementById("main");
const $nav = document.getElementById("nav");
const $status = document.getElementById("status");
const $theme = document.getElementById("theme");

// ----- small helpers -----
const NS = "http://www.w3.org/2000/svg";
/** The KingsAuth mark: six blocks, two per stroke, on a 76 x 84 grid. */
function mark(width) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 76 84");
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(Math.round(width * 84 / 76)));
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "KingsAuth logo");
  for (const [x, y, w, hh] of [[0, 0, 24, 40], [0, 44, 24, 40], [28, 16, 24, 24], [52, 0, 24, 24], [28, 44, 24, 24], [52, 60, 24, 24]]) {
    const r = document.createElementNS(NS, "rect");
    for (const [k, v] of Object.entries({ x, y, width: w, height: hh })) r.setAttribute(k, String(v));
    svg.append(r);
  }
  return svg;
}
// Elements get the design system's classes here, so the screens below stay plain.
function styled(tag, attrs) {
  const c = attrs?.class ?? "";
  if (tag === "button" && !/\bnavlink\b/.test(c)) return { ...attrs, class: "ka-btn" + (/\bprimary\b/.test(c) ? "" : /\boutline\b/.test(c) ? " ka-btn-outline" : " ka-btn-secondary") + (/\bblock\b/.test(c) ? " ka-btn-block" : "") };
  if (tag === "a" && /\bbutton\b/.test(c)) return { ...attrs, class: "ka-btn" + (/\bprimary\b/.test(c) ? "" : " ka-btn-secondary") };
  if (tag === "input" || tag === "select") return { ...attrs, class: "ka-input" };
  return attrs;
}
function h(tag, attrs, ...kids) {
  attrs = styled(tag, attrs);
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v == null) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const say = (text) => { $status.textContent = ""; setTimeout(() => { $status.textContent = text; }, 30); };
const fmtDate = (ms) => new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
const fmtNum = (n) => new Intl.NumberFormat().format(n);

class ApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new ApiError(0, "offline", "Could not reach the dashboard. Check your connection and try again."); }
  let json = null;
  try { json = await res.json(); } catch { /* no body */ }
  if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? "error", json?.error?.message ?? "Something went wrong. Try again.");
  return json;
}

const state = { me: null, config: { kingschat: false, passkeys: true, paymentsLive: false }, reveal: null };

// ----- routing -----
function go(path, replace) {
  if (replace) history.replaceState(null, "", path); else history.pushState(null, "", path);
  route();
}
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("a[data-link]");
  if (a && !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey) { e.preventDefault(); go(a.getAttribute("href")); }
});
addEventListener("popstate", route);

async function route() {
  try {
    if (!state.me) {
      state.me = (await api("GET", "/dash/me")).user;
    }
    renderNav();
    const path = location.pathname;
    if (path === "/accept-invitation") return show(await invitationPage());
    if (!state.me) return show(signInPage());
    const m = /^\/projects\/(prj[0-9a-f]+)$/.exec(path);
    if (m) return show(await projectPage(m[1]));
    if (path !== "/") return go("/", true);
    return show(await projectsPage());
  } catch (e) {
    show(h("div", { class: "card" }, h("h1", {}, "Something went wrong"), h("p", { role: "alert" }, e.message), h("button", { onclick: route }, "Try again")));
  }
}
function show(page) {
  document.title = (page.dataset.title ? page.dataset.title + " · " : "") + "KingsAuth dashboard";
  $main.replaceChildren(page);
  $main.focus({ preventScroll: true });
  scrollTo(0, 0);
}

function renderNav() {
  $nav.replaceChildren(...(state.me ? [
    h("span", { class: "who" }, state.me.name || state.me.email || "Signed in"),
    h("a", { class: "navlink", href: "/", "data-link": true, "aria-current": location.pathname === "/" ? "page" : null }, "projects"),
    state.config.passkeys && window.PublicKeyCredential ? h("button", { type: "button", class: "navlink", onclick: addPasskey }, "add a passkey") : null,
    h("button", { type: "button", class: "navlink", onclick: signOut }, "sign out"),
  ] : []), $theme);
}
async function signOut() {
  await api("POST", "/api/auth/sign-out").catch(() => {});
  state.me = null;
  go("/", true);
}

function errorBox(id) { return h("p", { class: "notice bad", id, role: "alert", hidden: true }); }
function fail(box, err) { box.textContent = err.message; box.hidden = false; box.scrollIntoView({ block: "nearest" }); }
function clear(box) { box.hidden = true; box.textContent = ""; }
function field(label, input, hint) {
  const id = "f" + Math.random().toString(36).slice(2, 8);
  input.id = id;
  if (hint) input.setAttribute("aria-describedby", id + "-hint");
  return h("div", { class: "field" }, h("label", { for: id, class: "ka-label" }, label), input, hint ? h("p", { class: "ka-hint", id: id + "-hint" }, hint) : null);
}
/** Runs an async action from a form, with the button disabled and errors shown. */
function submit(form, box, work) {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clear(box);
    const btn = form.querySelector("button[type=submit]");
    if (btn) btn.disabled = true;
    try { await work(new FormData(form)); } catch (err) { fail(box, err); } finally { if (btn) btn.disabled = false; }
  });
}

// ----- sign in and sign up -----
function signInPage() {
  let mode = "in";
  const root = h("div", { class: "auth" });
  root.dataset.title = "Sign in";
  const draw = () => {
    const err = errorBox("auth-error");
    const form = h("form", { novalidate: false },
      mode === "up" ? field("Your name", h("input", { type: "text", name: "name", autocomplete: "name", required: true })) : null,
      field("Email", h("input", { type: "email", name: "email", autocomplete: "email", placeholder: "user@email.com", required: true })),
      field("Password", h("input", { type: "password", name: "password", autocomplete: mode === "up" ? "new-password" : "current-password", required: true, minlength: "8" }),
        mode === "up" ? "At least 8 characters." : null),
      h("button", { type: "submit", class: (state.config.kingschat ? "" : "primary ") + "block" }, mode === "up" ? "Create account" : "Sign in"));
    submit(form, err, async (fd) => {
      const email = String(fd.get("email")).trim();
      const password = String(fd.get("password"));
      if (mode === "up") await api("POST", "/api/auth/sign-up/email", { email, password, name: String(fd.get("name")).trim() });
      else await api("POST", "/api/auth/sign-in/email", { email, password });
      state.me = null;
      say(mode === "up" ? "Account created." : "Signed in.");
      go("/", true);
    });
    const tab = (id, label) => h("button", { type: "button", role: "tab", "aria-selected": String(mode === id), onclick: () => { mode = id; draw(); } }, label);
    const kc = state.config.kingschat;
    const pk = state.config.passkeys && window.PublicKeyCredential;
    root.replaceChildren(
      h("div", { class: "ka-card" },
        mark(32),
        h("h1", { class: "ka-card-title" }, mode === "up" ? "Sign up" : "Sign in"),
        h("p", { class: "ka-card-text" }, "Projects, keys, usage and plans for what KingsAuth hosts."),
        kc ? h("button", { type: "button", class: "primary block", id: "kingschat", onclick: () => { location.href = "/api/auth/sign-in/kingschat?callbackURL=/"; } }, "Continue with KingsChat") : null,
        kc ? h("div", { class: "ka-divider" }, h("span", { class: "ka-label" }, "or")) : null,
        h("div", { class: "tabs", role: "tablist", "aria-label": "Sign in or sign up" }, tab("in", "Sign in"), tab("up", "Sign up")),
        err,
        form,
        pk ? h("button", { type: "button", class: "block", onclick: () => passkeySignIn(err) }, "Sign in with a passkey") : null,
        h("span", { class: "ka-hint" }, "After you sign up we email a link to confirm your address. You can use the dashboard before you do; joining a team by invitation needs it.")));
  };
  draw();
  return root;
}

// ----- passkeys -----
async function passkeySignIn(box) {
  clear(box);
  try {
    const { options } = await api("POST", "/api/auth/passkey/authenticate/options", {});
    const credential = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) });
    await api("POST", "/api/auth/passkey/authenticate/verify", { credential: credential.toJSON() });
    state.me = null;
    go("/", true);
  } catch (e) { fail(box, e instanceof ApiError ? e : new Error("The passkey was not used. Try again, or sign in with your password.")); }
}
async function addPasskey() {
  try {
    const { options } = await api("POST", "/api/auth/passkey/register/options", {});
    const credential = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) });
    await api("POST", "/api/auth/passkey/register/verify", { credential: credential.toJSON() });
    say("Passkey added. You can use it to sign in.");
    alert("Passkey added. You can use it to sign in next time.");
  } catch (e) { alert(e instanceof ApiError ? e.message : "The passkey was not added."); }
}

// ----- projects -----
async function projectsPage() {
  const { projects } = await api("GET", "/dash/projects");
  const err = errorBox("p-error");
  const form = h("form", { class: "inline" },
    field("Project name", h("input", { type: "text", name: "name", maxlength: "60", required: true, autocomplete: "off" })),
    h("button", { type: "submit", class: "primary" }, "Create a project"));
  submit(form, err, async (fd) => {
    const r = await api("POST", "/dash/projects", { name: String(fd.get("name")).trim() });
    state.reveal = { projectId: r.project.id, key: r.apiKey, name: "Default key" };
    go("/projects/" + r.project.id);
  });
  const page = h("div", {},
    h("h1", {}, "Your projects"),
    h("p", { class: "lede" }, "A project is one app that uses KingsAuth wallets. It has its own keys, usage, plan and team."),
    h("div", { class: "card" }, h("h2", {}, "New project"), err, form),
    projects.length
      ? h("ul", { class: "grid", role: "list" }, ...projects.map(projectCard))
      : h("p", { class: "muted" }, "No projects yet. Make your first one above."));
  page.dataset.title = "Projects";
  return page;
}
function projectCard(p) {
  return h("li", {}, h("a", { class: "card", href: "/projects/" + p.id, "data-link": true },
    h("h3", {}, p.name),
    h("p", { class: "small" }, h("span", { class: "tag" + (p.plan === "pro" ? " solid" : "") }, p.plan === "pro" ? "Pro" : "Free"), " ", p.disabled ? h("span", { class: "tag solid" }, "Switched off") : null),
    h("p", { class: "muted small" }, `${fmtNum(p.usage.count)} of ${fmtNum(p.usage.included)} transactions in ${p.usage.month}`),
    h("p", { class: "muted small" }, "Your role: " + p.role)));
}

async function projectPage(id) {
  let d;
  try { d = await api("GET", "/dash/projects/" + id); } catch (e) {
    if (e.status === 404) { const p = h("div", { class: "card" }, h("h1", {}, "Project not found"), h("p", {}, "It may have been deleted, or you may not be on its team."), h("a", { href: "/", "data-link": true, class: "button" }, "Back to projects")); p.dataset.title = "Not found"; return p; }
    throw e;
  }
  const refresh = () => route();
  const { project: p, entitlement: ent, keys, can } = d;
  const page = h("div", { class: "stack" });
  page.dataset.title = p.name;

  page.append(h("p", {}, h("a", { href: "/", "data-link": true }, "All projects")),
    h("div", { class: "row" }, h("h1", {}, p.name), h("span", { class: "tag quiet" }, "Your role: " + p.role)));

  // The key shown once, right after it is made.
  if (state.reveal?.projectId === id) {
    const r = state.reveal;
    page.append(h("section", { class: "card", "aria-labelledby": "reveal-h" },
      h("h2", { id: "reveal-h" }, "Copy your key now"),
      h("p", { class: "notice warn" }, "This is the only time the whole key is shown. Put it in your server's environment as KINGSAUTH_PROJECT_KEY. Never put it in front-end code."),
      h("code", { class: "secret", id: "revealed-key" }, r.key),
      h("div", { class: "inline" },
        h("button", { type: "button", class: "primary", onclick: async (e) => { await navigator.clipboard?.writeText(r.key).catch(() => {}); e.target.textContent = "Copied"; say("Key copied."); } }, "Copy key"),
        h("button", { type: "button", onclick: () => { state.reveal = null; refresh(); } }, "I have saved it"))));
  }

  // Usage
  const u = p.usage;
  page.append(h("section", { class: "card", "aria-labelledby": "usage-h" },
    h("h2", { id: "usage-h" }, "Usage this month"),
    h("p", {}, h("strong", { id: "usage-text" }, `${fmtNum(u.count)} of ${fmtNum(u.included)}`), ` wallet transactions in ${u.month}`),
    h("progress", { max: String(u.included), value: String(Math.min(u.count, u.included)), "aria-label": `${u.count} of ${u.included} transactions used` }),
    p.plan === "pro"
      ? h("p", { class: "muted small" }, `Pro includes ${fmtNum(u.included)} a month; more are US$0.005 each.${u.overageCents ? ` Extra so far: US$${(u.overageCents / 100).toFixed(2)}.` : ""}`)
      : h("p", { class: "muted small" }, "Free includes 1,000 a month. Past that, new sends wait for next month or an upgrade.")));

  // Plan
  const planBox = errorBox("plan-error");
  const upgrade = h("button", { type: "button", class: "primary", disabled: !can.billing || p.plan === "pro", onclick: async (e) => {
    clear(planBox); e.target.disabled = true;
    try {
      const r = await api("POST", `/dash/projects/${id}/upgrade`, { provider: "usd" });
      note.replaceChildren(h("p", {}, `A checkout was made for US$${(r.payment.usdCents / 100).toFixed(2)} (reference ${r.payment.id}). Payments are not live yet, so nothing can be paid and your plan has not changed.`),
        h("p", { class: "muted small" }, "When the owner connects a payment provider, this button opens its checkout."));
      note.hidden = false;
    } catch (err) { fail(planBox, err); } finally { e.target.disabled = !can.billing || p.plan === "pro"; }
  } }, "Upgrade to Pro");
  const note = h("div", { class: "notice", id: "payment-note", hidden: true, role: "status" });
  page.append(h("section", { class: "card", "aria-labelledby": "plan-h" },
    h("h2", { id: "plan-h" }, "Plan"),
    h("p", {}, h("span", { class: "tag" + (p.plan === "pro" ? " solid" : ""), id: "plan-badge" }, p.plan === "pro" ? "Pro" : "Free"),
      p.paidUntil ? ` paid until ${fmtDate(p.paidUntil)}${p.cancelAtEnd ? ", then back to Free" : ""}` : ""),
    ent ? h("p", { id: "entitlement" }, "Entitlement: ", h("span", { class: "tag" + (ent.blocked || ent.reason === "disabled" ? " solid" : "") },
      ent.blocked ? "sends blocked (free quota used)" : ent.reason === "disabled" ? "switched off" : "current"), ` · signed for ${ent.plan === "pro" ? "Pro features" : "the Free plan"}, renews by ${fmtDate(ent.expiresAt)}`)
      : h("p", { class: "muted" }, "The entitlement could not be read just now."),
    h("p", { class: "notice warn", id: "payments-not-live" }, h("strong", {}, "Payments not live. "), "Pro costs US$29 a month for each project. The checkout below is a stand-in until a payment provider is connected."),
    planBox, upgrade, note));

  // Keys
  const keyErr = errorBox("key-error");
  const keyForm = h("form", { class: "inline" }, field("Name for the new key", h("input", { type: "text", name: "name", maxlength: "60", placeholder: "For example: production server", autocomplete: "off" })),
    h("button", { type: "submit", class: "primary", disabled: !can.write }, "Create a key"));
  submit(keyForm, keyErr, async (fd) => {
    const r = await api("POST", `/dash/projects/${id}/keys`, { name: String(fd.get("name")).trim() });
    state.reveal = { projectId: id, key: r.apiKey, name: String(fd.get("name")).trim() || "Key" };
    refresh();
  });
  page.append(h("section", { class: "card", "aria-labelledby": "keys-h" },
    h("h2", { id: "keys-h" }, "API keys"),
    h("p", { class: "muted" }, "A key lets your server report usage and ask for its plan. The whole key is shown once, when it is made."),
    keyErr,
    keys.length ? h("div", { class: "scroll" }, h("table", { class: "table" },
      h("caption", { class: "sr" }, "API keys"),
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Name"), h("th", { scope: "col" }, "Starts with"), h("th", { scope: "col" }, "Made"), h("th", { scope: "col" }, h("span", { class: "sr" }, "Actions")))),
      h("tbody", {}, ...keys.map((k) => h("tr", {}, h("td", {}, k.name), h("td", {}, h("code", {}, k.prefix)), h("td", {}, fmtDate(k.createdAt)),
        h("td", {}, h("button", { type: "button", class: "danger", disabled: !can.write, "aria-label": `Revoke the key ${k.name}`, onclick: async () => {
          if (!confirm(`Revoke "${k.name}"? Servers using it stop working at once.`)) return;
          try { await api("DELETE", `/dash/projects/${id}/keys/${k.id}`); say("Key revoked."); refresh(); } catch (err) { fail(keyErr, err); }
        } }, "Revoke")))))))
      : h("p", { class: "muted" }, "No keys. Make one to connect your server."),
    keyForm));

  // Switch
  const killErr = errorBox("kill-error");
  const off = p.disabled;
  const operator = off && p.disabledBy === "operator";
  page.append(h("section", { class: "card", "aria-labelledby": "kill-h" },
    h("h2", { id: "kill-h" }, "Kill switch"),
    h("p", {}, off ? h("span", { class: "tag solid", id: "kill-state" }, operator ? "Switched off by the service operator" : "Switched off") : h("span", { class: "tag", id: "kill-state" }, "On")),
    h("p", { class: "muted" }, "Switching a project off turns its Pro features off at once. Plain sends and your users' wallets are never held hostage: nothing is frozen."),
    operator ? h("p", { class: "notice warn" }, "The operator switched this project off. Only they can switch it back on.") : null,
    killErr,
    h("button", { type: "button", class: off ? "primary" : "danger", disabled: !can.write || operator, onclick: async () => {
      try { await api("POST", `/dash/projects/${id}/kill`, { on: !off }); say(off ? "Project switched on." : "Project switched off."); refresh(); } catch (err) { fail(killErr, err); }
    } }, off ? "Switch on" : "Switch off")));

  // Team
  page.append(await teamSection(id, can));

  // Settings
  const setErr = errorBox("settings-error");
  const rename = h("form", { class: "inline" }, field("Project name", h("input", { type: "text", name: "name", maxlength: "60", value: p.name, required: true, autocomplete: "off" })),
    h("button", { type: "submit", disabled: !can.write }, "Rename"));
  submit(rename, setErr, async (fd) => { await api("PATCH", `/dash/projects/${id}`, { name: String(fd.get("name")).trim() }); say("Renamed."); refresh(); });
  const del = h("form", { class: "inline" }, field("Type the project's name to delete it", h("input", { type: "text", name: "confirm", autocomplete: "off" }), "This removes its keys and usage counts. It cannot be undone."),
    h("button", { type: "submit", class: "danger", disabled: !can.delete }, "Delete project"));
  submit(del, setErr, async (fd) => {
    if (String(fd.get("confirm")).trim() !== p.name) throw new Error("That is not the project's name.");
    await api("DELETE", `/dash/projects/${id}`);
    say("Project deleted.");
    go("/", true);
  });
  page.append(h("section", { class: "card", "aria-labelledby": "settings-h" }, h("h2", { id: "settings-h" }, "Settings"), setErr, rename,
    h("hr"), can.delete ? del : h("p", { class: "muted" }, "Only an owner can delete a project.")));
  return page;
}

async function teamSection(id, can) {
  const t = await api("GET", `/dash/projects/${id}/team`);
  const err = errorBox("team-error");
  const roleSelect = (name, current) => h("select", { name }, ...t.roles.filter((r) => r !== "owner" || current === "owner").map((r) => h("option", { value: r, selected: r === current }, r)));
  const invite = h("form", { class: "inline" },
    field("Email to invite", h("input", { type: "email", name: "email", required: true, autocomplete: "off" })),
    field("Role", roleSelect("role", "viewer")),
    h("button", { type: "submit", class: "primary", disabled: !can.invite }, "Send invitation"));
  submit(invite, err, async (fd) => {
    await api("POST", `/dash/projects/${id}/team/invite`, { email: String(fd.get("email")).trim(), role: String(fd.get("role")) });
    say("Invitation sent.");
    route();
  });
  const act = (path, body, msg) => async () => { try { await api("POST", `/dash/projects/${id}/team/${path}`, body); say(msg); route(); } catch (e) { fail(err, e); } };
  return h("section", { class: "card", "aria-labelledby": "team-h" },
    h("h2", { id: "team-h" }, "Team"),
    h("p", { class: "muted" }, "Owners do everything. Admins manage the team and billing. Developers manage keys, the name and the switch. Viewers only look."),
    err,
    h("div", { class: "scroll" }, h("table", { class: "table" },
      h("caption", { class: "sr" }, "Team members"),
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Person"), h("th", { scope: "col" }, "Role"), h("th", { scope: "col" }, h("span", { class: "sr" }, "Actions")))),
      h("tbody", {}, ...t.members.map((m) => h("tr", {},
        h("td", {}, (m.user?.name || m.user?.email || "Someone") + (m.isYou ? " (you)" : ""), m.user?.email ? h("div", { class: "muted small" }, m.user.email) : null),
        h("td", {}, can.manageMembers && !m.isYou ? (() => { const s = roleSelect("role", m.role); s.setAttribute("aria-label", `Role of ${m.user?.name || "this person"}`); s.addEventListener("change", () => act("role", { memberId: m.id, role: s.value }, "Role changed.")()); return s; })() : m.role),
        h("td", {}, can.manageMembers || m.isYou ? h("button", { type: "button", class: "danger", onclick: () => { if (confirm(m.isYou ? "Leave this project?" : "Remove this person?")) act("remove", { memberId: m.id }, "Removed.")().then(() => m.isYou && go("/", true)); } }, m.isYou ? "Leave" : "Remove") : null)))))),
    t.invitations.length ? h("div", {}, h("h3", {}, "Waiting for an answer"), h("ul", {}, ...t.invitations.map((i) => h("li", {}, `${i.email} as ${i.role} `, h("button", { type: "button", class: "link", onclick: act("revoke", { invitationId: i.id }, "Invitation withdrawn.") }, "Withdraw"))))) : null,
    h("h3", {}, "Invite someone"), invite);
}

// ----- accepting an invitation -----
async function invitationPage() {
  const token = new URLSearchParams(location.search).get("token") ?? "";
  const page = h("div", { class: "auth" });
  page.dataset.title = "Invitation";
  let info = null;
  try { info = (await api("GET", "/api/auth/org/invitation?token=" + encodeURIComponent(token))).invitation; } catch { /* shown below */ }
  if (!info) { page.append(h("div", { class: "card" }, h("h1", {}, "This invitation cannot be used"), h("p", {}, "It has expired, was withdrawn, or was already used. Ask for a new one."), h("a", { class: "button", href: "/", "data-link": true }, "Go to the dashboard"))); return page; }
  const err = errorBox("inv-error");
  page.append(h("div", { class: "card" }, h("h1", {}, "Join " + info.organization.name),
    h("p", {}, `You were invited as ${info.role} on this project, with the email ${info.email}.`),
    state.me ? h("div", {}, err, h("button", { type: "button", class: "primary", onclick: async (e) => {
      clear(err); e.target.disabled = true;
      try { await api("POST", "/api/auth/org/invitation/accept", { token }); say("You joined the project."); go("/", true); }
      catch (x) { fail(err, x.code === "email_not_verified" ? new Error("Confirm your email first: open the link we sent when you signed up, then come back to this page.") : x.code === "invitation_email_mismatch" ? new Error(`Sign in with ${info.email} to accept this invitation.`) : x); }
      finally { e.target.disabled = false; }
    } }, "Accept the invitation"))
      : h("div", {}, h("p", {}, "Sign in or sign up with that email first, then open this link again."), h("a", { class: "button primary", href: "/", "data-link": true }, "Sign in or sign up"))));
  return page;
}

// ----- start -----
try { Object.assign(state.config, await api("GET", "/dash/config")); } catch { /* defaults */ }
route();
