const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TZ = "America/New_York";
const fmt = (iso) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ }) + " ET";
const fmtD = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: TZ });
const money = (n) => { const [d, c] = Number(n).toFixed(2).split("."); return `$${d.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${c}`; };
const VERDICT = { LOOKS_LIKE_YOU: "Looks like you", NOT_SURE: "Not sure", DOESNT_LOOK_LIKE_YOU: "Doesn't look like you" };

let status = null;
const key = () => localStorage.getItem("keyring.key");
const handle = () => localStorage.getItem("keyring.handle");

async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json" };
  if (key()) headers["X-Keyring-Key"] = key();
  const r = await fetch(path, { method: opts.method || "GET", headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, data };
}
function toast(msg, kind = "") { const t = $("#toast"); t.hidden = false; t.className = `toast ${kind}`; t.innerHTML = msg; }

async function loadStatus() {
  status = (await api("/api/status")).data;
  const pp = $("#ppStatus");
  pp.textContent = status.paypal.authOk ? "PayPal sandbox: connected" : `PayPal sandbox: ${status.paypal.error || "not connected"}`;
  pp.className = `pill ${status.paypal.authOk ? "ok" : "bad"}`;
  if (status.keyring && status.keyring.handle !== handle()) { localStorage.removeItem("keyring.key"); localStorage.removeItem("keyring.handle"); }
  if (!status.keyring) { localStorage.removeItem("keyring.key"); localStorage.removeItem("keyring.handle"); }
  renderKey();
  renderMerchants();
  renderBell();
  const note = $("#sessionNote");
  if (note) note.textContent = status.session?.isolated
    ? "This browser has its own private demo. Reset only clears your session, not anyone else's."
    : "Demo session ready.";
  const mt = status.model.metrics || {};
  $("#footerMeta").innerHTML = `Charge recognizer: logistic regression on ${status.model.features.length} features, trained on <b>synthetic</b> data (held-out ROC AUC ${mt.roc_auc ?? "?"} on synthetic data, not real-world performance). ${status.ai?.configured ? `Plain-English explanations and answers by Google Gemini (${esc(status.ai.models.join(" → "))}), grounded only in the model's facts; the score always comes from the model, and a labeled template is used if Gemini is unavailable.` : "Gemini not configured: explanations are deterministic templates."} Saved-card history before today is synthetic and labeled as such. PayPal sandbox only. MIT license.`;
}

function renderKey() {
  const has = !!key();
  $("#createKey").hidden = has || !!status.keyring;
  $("#keyStatus").textContent = has ? `Key: ${handle()}` : status.keyring ? "Key held elsewhere" : "No key yet";
  $("#keyStatus").className = `pill ${has ? "ok" : ""}`;
  const info = $("#keyInfo");
  if (has) { info.hidden = false; info.innerHTML = `<span class="muted small">Public handle (what merchants see):</span><code>${esc(handle())}</code><span class="muted small">Secret key: stored only in this browser · server keeps a SHA-256 hash</span>`; }
  else if (status.keyring) { info.hidden = false; info.innerHTML = `<span class="muted">A key exists but isn't in this browser. Reset the demo to start over.</span>`; }
  else info.hidden = true;
  const shop = $("#openShop");
  if (shop) { shop.disabled = false; shop.title = has ? "Open smart checkout for the $2,450 designer dress" : "See the payment benefits. Create a key to confirm a purchase."; }
}

function renderMerchants() {
  $("#merchants").innerHTML = status.merchants.map((m) => `
    <div class="merchant" data-m="${m.id}">
      <div><b>${m.emoji} ${esc(m.name)}</b><div class="cat">${esc(m.category)}${m.subscription ? ` · ${esc(m.subscription.plan)} ${money(m.subscription.amount)}/${m.subscription.intervalDays}d` : ""}</div></div>
      <button class="primary" data-save="${m.id}" ${key() ? "" : "disabled"} title="${key() ? "Save this card in the merchant's PayPal vault" : "Create your key first"}">Save card at checkout (•••• ${m.testCardLast4})</button>
      <div class="presets">${m.presets.map((p, i) => `<button class="secondary" data-charge="${m.id}" data-i="${i}" ${key() ? "" : "disabled"} title="${key() ? esc(p.hint || p.label) : "Create your key first"}">Merchant charges: ${esc(p.label)}</button>`).join("")}</div>
      <div class="pp-accept"><img src="/marks/pp_cc_mark_37x23.jpg" width="37" height="23" alt="PayPal Acceptance Mark"></div>
    </div>`).join("");
}

async function refresh() {
  if (!key()) { $("#cards").innerHTML = `<p class="muted">Create your key first.</p>`; $("#charges").innerHTML = ""; $("#apiLog").innerHTML = ""; return; }
  const [c, ch, lg] = await Promise.all([api("/api/key/cards"), api("/api/key/charges"), api("/api/key/api-log")]);
  renderCards(c.data.cards || []);
  cardsById = Object.fromEntries((c.data.cards || []).map((x) => [x.id, x]));
  renderAlerts();
  renderCharges(ch.data.charges || []);
  $("#apiLog").innerHTML = (lg.data.calls || []).map((x) => `<div><span class="m">${esc(fmt(x.at))}</span><span class="mono">${esc(x.method)} ${esc(x.path)}</span><span class="${x.ok ? "good" : "bad"}">${x.httpStatus ?? "-"}</span><span class="mono">${esc(x.id || "")} ${esc(x.status || "")} ${x.error ? `<span class="bad">${esc(x.error)}</span>` : ""} <span class="m">debug ${esc(x.debugId || "-")}</span></span></div>`).join("") || `<p class="muted">No calls yet.</p>`;
}

function renderCards(cards) {
  if (!cards.length) { $("#cards").innerHTML = `<p class="muted">No saved cards yet. Save a card at a merchant above.</p>`; return; }
  $("#cards").innerHTML = `<div class="row h"><span>Merchant</span><span>Card</span><span>Saved</span><span>Last charge</span><span>Subscription</span><span>Status</span><span>Actions</span></div>` +
    cards.map((c) => `<div class="row ${c.status}" data-card="${c.id}">
      <span>${c.merchant.emoji} <b>${esc(c.merchant.name)}</b><div class="m">${esc(c.merchant.category)}</div></span>
      <span>${c.productName ? `<div><b>${esc(c.productName)}</b></div>` : ""}${esc(c.brand)} •••• ${esc(c.last4)}<div><span class="src ${c.source === "paypal_vault" ? "real" : "sim"}" title="${esc(c.simulatedReason || c.paymentTokenId || "")}">${c.source === "paypal_vault" ? "PayPal vault token" : "simulated"}</span></div>${c.vaultCheck ? `<div class="m">${c.vaultCheck.listed ? "✓ in PayPal vault" : "✗ not in vault"} (${esc(c.vaultCheck.via)})</div>` : ""}</span>
      <span>${fmtD(c.storySavedAt)}<div class="m" title="Real PayPal create_time of the sandbox token">token ${fmtD(c.tokenCreatedAt)}</div></span>
      <span>${c.lastCharge ? `${money(c.lastCharge.amount)}<div class="m">${fmtD(c.lastCharge.at)}</div>` : "—"}</span>
      <span>${c.activeSubscription ? `<span class="sub">● Active ${money(c.activeSubscription.amount)}/${c.activeSubscription.intervalDays}d</span>` : `<span class="m">None</span>`}</span>
      <span><span class="status ${c.status}">${c.status}</span></span>
      <span class="btns">${c.status === "revoked" ? `<span class="m">Revoked ${fmtD(c.revokedAt)}</span>` : `
        <button class="secondary" data-lock="${c.id}" data-locked="${c.locked}">${c.locked ? "Unlock" : "Lock"}</button>
        <button class="bad" data-revoke="${c.id}">Revoke</button>`}</span>
    </div>`).join("");
}

function renderCharges(charges) {
  const shown = charges.filter((c) => c.source !== "synthetic_history").concat(charges.filter((c) => c.source === "synthetic_history").slice(0, 6));
  if (!shown.length) { $("#charges").innerHTML = `<p class="muted">No charges yet.</p>`; return; }
  const hidden = charges.length - shown.length;
  $("#charges").innerHTML = `<div class="row charge h"><span>When</span><span>Merchant</span><span>Amount</span><span>Result</span><span>Recognizer</span><span>Source</span></div>` +
    shown.map((c) => `<div class="row charge" data-charge-id="${c.id}">
      <span class="m">${fmt(c.at)}</span><span>${esc(c.merchantName)}<div class="m">${esc(c.description)}</div></span><span>${money(c.amount)}</span>
      <span><span class="status ${c.status}">${c.status}</span></span>
      <span>${c.verdict ? `<span class="badge ${c.verdict}">${VERDICT[c.verdict]} · ${Math.round(c.looksLikeYou * 100)}%</span>` : `<span class="m">Explain →</span>`}</span>
      <span>${c.source === "paypal_sandbox" ? `<span class="src real">PayPal ${esc(c.orderId || "")}</span>` : c.source === "simulated" ? `<span class="src sim">simulated</span>` : `<span class="src">synthetic history</span>`}${c.userConfirmedLegitimate ? ` <span class="src legit">Confirmed legitimate</span>` : ""}</span>
    </div>`).join("") + (hidden > 0 ? `<p class="muted small">+ ${hidden} older synthetic-history charges (baseline for the recognizer).</p>` : "");
}

async function openCharge(id) {
  const r = await api(`/api/key/charges/${id}/explain`);
  if (!r.ok) return toast(esc(r.data.error), "err");
  const { charge: c, card, recognition: g } = r.data;
  $("#drawerContent").innerHTML = `
    <p class="muted small">I don't recognize this charge</p>
    <h2 style="margin:0">${money(c.amount)} · ${esc(card.merchant.name)}</h2>
    <p class="muted">${fmt(c.at)} · <span class="status ${c.status}">${c.status}</span></p>
    ${c.blockedReason ? `<div class="warn">${esc(c.blockedReason)}${c.paypalRejection ? `<div class="m">PayPal check on the deleted token: ${esc(c.paypalRejection.method)} ${esc(c.paypalRejection.path)} → ${c.paypalRejection.httpStatus} ${esc(c.paypalRejection.error || "")}</div>` : ""}</div>` : ""}
    <div class="verdict ${g.verdict}"><div class="big">${esc(g.headline)}</div><div class="meter"><i style="width:${Math.round(g.looksLikeYou * 100)}%"></i></div><div class="m" style="margin-top:6px">Score: Keyring's fraud model (logistic regression)</div>
      <div id="aiExplain" class="ai loading"><span class="ai-src">Asking Gemini…</span><p class="muted">Writing a plain-English explanation from the facts below.</p></div></div>
    <div class="card ask"><h3>Ask about this charge</h3>
      <form id="askForm" data-charge="${esc(c.id)}"><input id="askInput" maxlength="500" placeholder="e.g. Why did ${esc(card.merchant.name)} charge me?" autocomplete="off"><button class="primary" type="submit">Ask</button></form>
      <div class="chips"><button class="secondary chip" data-q="Why did ${esc(card.merchant.name)} charge me?">Why did ${esc(card.merchant.name)} charge me?</button><button class="secondary chip" data-q="Should I lock this card?">Should I lock this card?</button><button class="secondary chip" data-q="What happens to my subscription if I revoke this card?">What if I revoke it?</button></div>
      <div id="askOut"></div></div>
    <div class="card"><h3>What we know</h3><ul>${g.facts.map((f) => `<li>${esc(f)}</li>`).join("")}</ul></div>
    <div class="card"><h3>Model's top reasons</h3><ul>${g.topReasons.map((t) => `<li>${t.direction === "you" ? "✓ looks like you" : "⚠ not like you"}: ${esc(t.label)} <span class="m">(${t.impact > 0 ? "+" : ""}${t.impact})</span></li>`).join("") || "<li>No strong signals.</li>"}</ul>
      <p class="m">Logistic regression trained on synthetic data. These facts and reasons are deterministic; Gemini only rewrites them in plain English.</p></div>
    <div class="card"><h3>Card</h3><div class="kv">
      <span>Card</span><span>${esc(card.brand)} •••• ${esc(card.last4)}</span>
      <span>Saved at merchant</span><span>${fmtD(card.storySavedAt)} <span class="m">(story date; sandbox token created ${fmt(card.tokenCreatedAt)})</span></span>
      <span>Vault token</span><span class="mono">${esc(card.paymentTokenId)}</span>
      <span>PayPal order</span><span class="mono">${esc(c.orderId || "—")} ${c.captureId ? `/ capture ${esc(c.captureId)}` : ""}</span>
      <span>Status</span><span>${esc(card.status)}</span></div>
      ${card.status === "active" ? `<div class="btns" style="margin-top:10px"><button class="secondary" data-lock="${card.id}" data-locked="false">Lock this card</button><button class="bad" data-revoke="${card.id}">Revoke this card</button></div>` : ""}
    </div>`;
  $("#drawerContent").dataset.view = "charge";
  $("#drawer").hidden = false;
  loadAiExplain(c.id, card);
}

const ACTION = { keep: "Keep it", lock_card: "Lock this card", unlock_card: "Unlock this card", revoke_card: "Revoke this card", dispute: "Dispute the charge" };
const srcLabel = (a, verb = "Explained") => a.source === "gemini" ? `<span class="ai-src gem">✦ ${verb} by Gemini <span class="m">${esc(a.model || "")}</span></span>` : `<span class="ai-src tpl">Template fallback <span class="m">Gemini unavailable${a.attempts?.length ? ` (${esc(a.attempts.map((x) => `${x.model}: ${x.httpStatus ?? ""} ${x.error || "ok"}`).join("; ").slice(0, 140))})` : ""}</span></span>`;
/** Turn a suggested action into a button. Nothing runs until the cardholder clicks it and confirms. */
function actionButton(action, card) {
  if (!card || !action || action === "none") return "";
  if (action === "keep") return `<div class="m">Suggested: keep it. No action needed.</div>`;
  if (action === "dispute") return `<div class="m">Suggested: dispute it with your card issuer or through PayPal. Keyring doesn't file disputes for you.</div>`;
  const attr = action === "revoke_card" ? `data-revoke="${esc(card.id)}" class="bad"` : `data-lock="${esc(card.id)}" data-locked="${action === "unlock_card"}" class="secondary"`;
  return `<div class="btns" style="margin-top:8px"><button ${attr}>${ACTION[action]}${card.merchant ? ` at ${esc(typeof card.merchant === "string" ? card.merchant : card.merchant.name)}` : ""}</button><span class="m" style="align-self:center">Suggested · you confirm</span></div>`;
}

async function loadAiExplain(chargeId, card) {
  const r = await api(`/api/key/charges/${chargeId}/ai-explain`, { method: "POST", body: {} });
  const el = $("#aiExplain");
  if (!el) return;
  el.classList.remove("loading");
  if (!r.ok) { el.innerHTML = `<span class="ai-src tpl">AI explanation failed</span><p>${esc(r.data.error || "")}</p>`; return; }
  const a = r.data.ai;
  el.dataset.source = a.source;
  el.innerHTML = `${srcLabel(a)}<p>${esc(a.explanation)}</p><p class="small"><b>Recommended: ${ACTION[a.recommendedAction] || esc(a.recommendedAction)}.</b> ${esc(a.actionReason)}</p>${["lock_card", "unlock_card", "revoke_card"].includes(a.recommendedAction) ? actionButton(a.recommendedAction, card) : ""}`;
}

async function ask(chargeId, question) {
  const out = $("#askOut");
  if (!question.trim()) return;
  out.innerHTML = `<div class="answer loading"><b>You:</b> ${esc(question)}<p class="muted">Thinking…</p></div>`;
  const r = await api("/api/key/ask", { method: "POST", body: { question, chargeId } });
  if (!r.ok) { out.innerHTML = `<div class="answer"><span class="bad">${esc(r.data.error || "failed")}</span></div>`; return; }
  const a = r.data;
  out.innerHTML = `<div class="answer" data-source="${a.source}"><div class="m"><b>You:</b> ${esc(question)}</div>${srcLabel(a, "Answered")}<p>${esc(a.answer)}</p>${actionButton(a.proposedAction, a.card)}</div>`;
}

async function lockCard(id, currentlyLocked) {
  const lock = !currentlyLocked;
  if (!confirm(lock ? "Lock this card? The merchant won't be able to charge it until you unlock it." : "Unlock this card and allow charges again?")) return;
  const r = await api(`/api/key/cards/${id}/lock`, { method: "POST", body: { confirm: true, locked: lock } });
  toast(r.ok ? `${lock ? "🔒 Locked" : "Unlocked"}: ${esc(r.data.card.merchant.name)} •••• ${esc(r.data.card.last4)}. Recorded as your consent.` : esc(r.data.error), r.ok ? "ok" : "err");
  $("#drawer").hidden = true; refresh();
}

async function revokeCard(id) {
  const r = await api(`/api/key/cards/${id}/revoke-intent`, { method: "POST" });
  if (!r.ok) return toast(esc(r.data.error), "err");
  const it = r.data.intent;
  $("#modalContent").innerHTML = `<h2 style="margin-top:0">Revoke this saved card?</h2>
    ${it.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join("")}
    ${it.requiresSubscriptionAck ? `<label class="ack"><input type="checkbox" id="ack"> I understand my subscription renewal will fail.</label>` : ""}
    <div class="btns" style="margin-top:12px"><button class="bad" id="doRevoke" ${it.requiresSubscriptionAck ? "disabled" : ""}>Yes, revoke it</button><button class="secondary" data-close>Cancel</button></div>`;
  $("#modal").hidden = false;
  $("#ack")?.addEventListener("change", (e) => { $("#doRevoke").disabled = !e.target.checked; });
  $("#doRevoke").onclick = async () => {
    const d = await api(`/api/key/cards/${id}/revoke`, { method: "POST", body: { intentId: it.id, confirm: true, acknowledgeSubscription: !!$("#ack")?.checked } });
    $("#modal").hidden = true; $("#drawer").hidden = true;
    toast(d.ok ? `Revoked ${esc(d.data.card.merchant.name)} •••• ${esc(d.data.card.last4)}. ${d.data.deleteCall ? `PayPal vault: DELETE → ${d.data.deleteCall.httpStatus}; GET afterwards → ${d.data.verifyCall?.httpStatus}.` : "(simulated card)"}` : esc(d.data.error), d.ok ? "ok" : "err");
    refresh();
  };
}


// ---------- proactive alerts ----------
// A new charge that Keyring's model scores below the alert threshold raises an alert on the server the moment it lands.
// The page gets it in real time (Server-Sent Events over an authenticated fetch stream; polling if the stream drops),
// shows a banner + bell, and fires a desktop notification if the user allowed it. Alerts never act on their own.
let alerts = [];
let cardsById = {};
let alertThreshold = 0.5;
const seenAlerts = new Set();
let streamLive = false, streamCtl = null;
const hiddenBanners = () => new Set(JSON.parse(sessionStorage.getItem("keyring.hiddenBanners") || "[]"));
const hideBanner = (id) => { const h = hiddenBanners(); h.add(id); sessionStorage.setItem("keyring.hiddenBanners", JSON.stringify([...h])); };
const RESOLUTION = { this_was_me: "You marked this as you (This was me). The card was not changed.", locked: "You locked this card. New charges at this merchant are blocked.", revoked: "You revoked this card. It was deleted from the merchant's PayPal vault." };

function alertHtml(a, where) {
  const pct = Math.round(a.looksLikeYou * 100);
  const card = cardsById[a.cardId];
  const cardStatus = card?.status || "active";
  const ai = a.ai;
  const aiHtml = a.aiPending
    ? `<div class="ai loading"><span class="ai-src">Asking Gemini…</span><p class="muted">Writing a plain-English explanation from the model's facts.</p></div>`
    : ai ? `<div class="ai">${srcLabel(ai)}<p>${esc(ai.explanation)}</p><p class="small"><b>Recommended: ${ACTION[ai.recommendedAction] || esc(ai.recommendedAction)}.</b> ${esc(ai.actionReason)}</p></div>` : "";
  const open = a.status === "open";
  const btns = open ? `<div class="btns alert-actions">
      ${cardStatus === "active" ? `<button class="primary" data-lock="${esc(a.cardId)}" data-locked="false">Lock card</button>` : cardStatus === "locked" ? `<span class="status locked">card locked</span>` : ""}
      ${cardStatus !== "revoked" ? `<button class="bad" data-revoke="${esc(a.cardId)}">Revoke card</button>` : ""}
      <button class="secondary" data-dismiss="${esc(a.id)}">This was me</button>
      <button class="secondary" data-charge-id="${esc(a.chargeId)}">View charge</button>
      ${where === "banner" ? `<span class="m">Nothing happens until you choose. Lock and revoke ask you to confirm.</span>` : ""}
    </div>` : `<p class="resolved">✓ ${esc(RESOLUTION[a.resolution] || "Reviewed.")} <button class="secondary chip" data-charge-id="${esc(a.chargeId)}">View charge</button></p>`;
  return `<div class="alert-item ${open ? "open" : "reviewed"}" data-alert="${esc(a.id)}">
    <div class="alert-title"><span class="alert-icon" aria-hidden="true">⚠</span><div><b>Suspicious charge: ${esc(a.merchantName)} charged ${money(a.amount)}</b>
      <div class="m">${esc(a.card)} · ${esc(fmt(a.chargeAt))} · ${esc(a.description)}</div></div></div>
    <div class="alert-score"><span class="badge ${esc(a.verdict)}">${VERDICT[a.verdict] || esc(a.verdict)} · ${pct}%</span><span class="m">Score from Keyring's fraud model. Alerts fire under ${Math.round(a.threshold * 100)}% "looks like you".</span></div>
    ${aiHtml}${btns}</div>`;
}

function renderBell() {
  const unread = alerts.filter((a) => a.status === "open" && !a.read).length;
  const b = $("#bell");
  b.hidden = !key();
  b.setAttribute("aria-label", `Alerts, ${unread} unread`);
  $("#bellCount").hidden = unread === 0;
  $("#bellCount").textContent = String(unread);
  const n = $("#enableNotif");
  if (!key() || !("Notification" in window)) n.hidden = true;
  else if (Notification.permission === "default") { n.hidden = false; n.disabled = false; n.textContent = "Enable desktop alerts"; }
  else if (Notification.permission === "granted") { n.hidden = false; n.disabled = true; n.textContent = "Desktop alerts on"; }
  else { n.hidden = false; n.disabled = true; n.textContent = "Desktop alerts blocked in browser"; }
}

function renderBanner() {
  const el = $("#alertBanner");
  const hidden = hiddenBanners();
  const open = alerts.filter((a) => a.status === "open" && !hidden.has(a.id));
  if (!key() || !open.length) { el.hidden = true; el.innerHTML = ""; return; }
  const a = open[0];
  el.innerHTML = `<div class="alert-banner-inner"><button class="close" data-hide-banner="${esc(a.id)}" aria-label="Hide this banner (the alert stays in the bell)">×</button>
    <p class="alert-kicker">Keyring alert · new charge doesn't look like you</p>${alertHtml(a, "banner")}
    ${open.length > 1 ? `<button class="secondary chip" data-open-alerts>+ ${open.length - 1} more open alert${open.length > 2 ? "s" : ""}</button>` : ""}</div>`;
  el.hidden = false;
}

function renderAlertsList() {
  const dc = $("#drawerContent");
  if ($("#drawer").hidden || dc.dataset.view !== "alerts") return;
  dc.innerHTML = `<p class="muted small">Suspicious-charge alerts</p><h2 style="margin:0 0 4px">Alerts</h2>
    <p class="muted small">Keyring raises an alert when a new charge scores under ${Math.round(alertThreshold * 100)}% "looks like you". It never locks or revokes on its own.</p>
    ${alerts.length ? alerts.map((a) => alertHtml(a, "list")).join("") : `<p class="muted">No alerts yet. Charges that look like you don't raise one.</p>`}`;
}

function renderAlerts() { renderBell(); renderBanner(); renderAlertsList(); }

async function openAlerts() {
  $("#drawerContent").dataset.view = "alerts";
  $("#drawer").hidden = false;
  renderAlertsList();
  if (alerts.some((a) => !a.read)) { await api("/api/key/alerts/read", { method: "POST", body: {} }); alerts.forEach((a) => (a.read = true)); renderBell(); }
}

function notifyDesktop(a) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const n = new Notification(`Keyring: ${a.merchantName} charged ${money(a.amount)}`, { body: `${VERDICT[a.verdict] || a.verdict} (${Math.round(a.looksLikeYou * 100)}% looks like you) on ${a.card}. Open Keyring to lock, revoke, or mark "This was me".`, tag: a.id });
    n.onclick = () => { window.focus(); openAlerts(); n.close(); };
  } catch { /* some browsers only allow notifications from a service worker */ }
}

function upsertAlert(a) {
  const i = alerts.findIndex((x) => x.id === a.id);
  if (i >= 0) alerts[i] = a; else alerts.unshift(a);
  alerts.sort((x, y) => y.createdAt.localeCompare(x.createdAt));
  if (!seenAlerts.has(a.id)) { seenAlerts.add(a.id); if (a.status === "open") notifyDesktop(a); }
}

async function loadAlerts({ initial = false } = {}) {
  if (!key()) { alerts = []; renderAlerts(); return; }
  const r = await api("/api/key/alerts");
  if (!r.ok) return;
  alertThreshold = r.data.threshold ?? alertThreshold;
  if (initial) r.data.alerts.forEach((a) => seenAlerts.add(a.id)); // don't re-notify alerts from before this page opened
  const fresh = r.data.alerts.filter((a) => !seenAlerts.has(a.id));
  alerts = r.data.alerts;
  fresh.forEach(upsertAlert);
  renderAlerts();
}

function onStreamEvent(chunk) {
  let event = "message", data = "";
  for (const line of chunk.split("\n")) { if (line.startsWith("event:")) event = line.slice(6).trim(); else if (line.startsWith("data:")) data += line.slice(5).trim(); }
  if (!data) return;
  const d = JSON.parse(data);
  if (event === "hello") { alertThreshold = d.threshold ?? alertThreshold; return loadAlerts(); }
  if (event === "alert") { const isNew = !alerts.some((x) => x.id === d.alert.id); upsertAlert(d.alert); renderAlerts(); if (isNew) refresh(); return; }
  if (event === "alerts") return loadAlerts();
  if (event === "reset") { alerts = []; seenAlerts.clear(); renderAlerts(); }
}

async function connectStream() {
  if (streamCtl) streamCtl.abort();
  if (!key()) return;
  const ctl = new AbortController(); streamCtl = ctl;
  try {
    const r = await fetch("/api/key/alerts/stream", { headers: { "X-Keyring-Key": key() }, signal: ctl.signal });
    if (!r.ok || !r.body) throw new Error(`stream ${r.status}`);
    streamLive = true;
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let i; while ((i = buf.indexOf("\n\n")) >= 0) { const c = buf.slice(0, i); buf = buf.slice(i + 2); try { await onStreamEvent(c); } catch {} }
    }
  } catch { /* fall through to polling + reconnect */ }
  streamLive = false;
  if (streamCtl === ctl && !ctl.signal.aborted) setTimeout(() => { if (streamCtl === ctl) connectStream(); }, 3000);
}
// Fallback: poll while the live stream is down.
setInterval(() => { if (!streamLive && key()) loadAlerts(); }, 5000);


// ---------- smart checkout (Maison Vale Boutique) ----------
const $$all = (s) => document.querySelectorAll(s);

function optionHtml(o, bestId) {
  const best = o.id === bestId;
  return `<label class="pay-option${best ? " best" : ""}" data-option="${esc(o.id)}">
      <input type="radio" name="shopPay" value="${esc(o.id)}" aria-label="${esc(o.productName)}">
      <span class="pay-box" aria-hidden="true"></span>
      <div class="pay-body">
        ${best ? `<div class="best-badge">Best value</div>` : ""}
        <div class="pay-title"><b>${esc(o.productName)}</b> · ${esc(o.brand)} •••• ${esc(o.last4)}
          ${o.simulated ? `<span class="src sim">simulated</span>` : `<span class="src real">PayPal vault</span>`}</div>
        <div class="pay-headline">${esc(o.benefits.headline)}</div>
        <p class="pay-math">${esc(o.benefits.math)}</p>
        <p class="pay-fee">Transfer fee: ${esc(o.benefits.feeLabel)}</p>
      </div>
    </label>`;
}

function benefitCardHtml(o, bestId) {
  const best = o.id === bestId;
  return `<article class="benefit-card${best ? " best" : ""}" data-benefit="${esc(o.id)}">
    ${best ? `<div class="best-badge">Best value</div>` : ""}
    <h3>${esc(o.productName)}</h3>
    <div class="m">${esc(o.brand)} •••• ${esc(o.last4)} ${o.simulated ? "· simulated ACH" : "· PayPal vault"}</div>
    <div class="pay-headline">${esc(o.benefits.headline)}</div>
    <p class="pay-math">${esc(o.benefits.math)}</p>
    <p class="pay-fee">Transfer fee: ${esc(o.benefits.feeLabel)}</p>
  </article>`;
}

async function loadCheckoutPreview() {
  const r = await api("/api/smart-checkout");
  if (!r.ok) { $("#benefitGrid").innerHTML = `<p class="muted">Could not load smart checkout benefits.</p>`; return null; }
  const q = r.data;
  $("#shopDisclaimer").textContent = q.disclaimer || q.purchase?.disclaimer || "";
  $("#benefitGrid").innerHTML = q.options.map((o) => benefitCardHtml(o, q.bestOptionId)).join("");
  $("#benefitTransfer").innerHTML = transferHtml(q.transfer);
  return q;
}

function transferHtml(tr) {
  const amount = status?.shop?.amount ?? 2450;
  return `<div class="transfer-compare">
    <h3>Cheapest transfer — fee to move ${money(amount)}</h3>
    ${tr.routes.map((r) => `<div class="transfer-row${r.cheapest ? " cheapest" : ""}"><span>${esc(r.label)}${r.cheapest ? " · cheapest" : ""}</span><span>${money(r.fee)}</span><span class="m">${esc(r.math)}</span></div>`).join("")}
    <p class="transfer-summary">${esc(tr.summary)}</p>
  </div>`;
}

function bindShopSelection() {
  const list = $("#shopContent .pay-list");
  const confirm = $("#confirmShop");
  if (!list || !confirm) return;
  const sync = () => {
    const sel = $("#shopContent input[name=shopPay]:checked");
    confirm.disabled = !sel || !key();
    confirm.title = !key() ? "Create your key first to confirm a purchase" : "";
    for (const lab of $$all("#shopContent .pay-option")) lab.classList.toggle("selected", !!lab.querySelector("input")?.checked);
  };
  list.addEventListener("change", sync);
  list.addEventListener("click", (e) => { if (e.target.closest(".pay-option")) setTimeout(sync, 0); });
}

function renderShop(data, recommendation) {
  const p = data.purchase;
  const rec = recommendation || { source: "template", text: data.templateRecommendation };
  const recSrc = rec.source === "gemini"
    ? `<span class="ai-src gem">✦ Suggested by Gemini <span class="m">${esc(rec.model || "")}</span></span>`
    : `<span class="ai-src tpl">Template recommendation</span>`;
  $("#shopContent").innerHTML = `
    <div class="dress-card">
      <div class="dress-art" aria-hidden="true">${esc(p.emoji || "👗")}</div>
      <div>
        <p class="shop-kicker">${esc(p.merchantName)}</p>
        <h2 style="margin:0">${esc(p.productName)}</h2>
        <p class="dress-price">${money(p.amount)}</p>
        <p class="legit">✓ You confirmed this purchase is legitimate.</p>
      </div>
    </div>
    <p class="disclaimer">${esc(p.disclaimer || data.disclaimer)}</p>
    <div class="pay-list" role="radiogroup" aria-label="Payment options">${data.options.map((o) => optionHtml(o, data.bestOptionId)).join("")}</div>
    ${transferHtml(data.transfer)}
    <div class="recommend" id="shopRec">${recSrc}<p>${esc(rec.text)}</p></div>
    <div class="shop-actions">
      <button class="primary" id="confirmShop" disabled>Confirm purchase · ${money(p.amount)}</button>
      <button class="secondary" data-close>Cancel</button>
      <p class="m" id="shopHint" style="margin:0;flex:1;min-width:16em">Select a payment option, then confirm. Card payments go through the PayPal sandbox; the bank transfer is a labeled simulation.</p>
    </div>`;
  bindShopSelection();
}

async function openShop() {
  const r = await api("/api/smart-checkout");
  if (!r.ok) return toast(esc(r.data.error || "Could not load checkout"), "err");
  renderShop(r.data);
  $("#shopModal").hidden = false;
  if (!key()) {
    const box = $("#shopRec");
    if (box) box.innerHTML = `<span class="ai-src tpl">Template recommendation</span><p>${esc(r.data.templateRecommendation)}</p><p class="m">Create your key to confirm a purchase. The benefit math above does not need a key.</p>`;
    const confirm = $("#confirmShop");
    if (confirm) { confirm.disabled = true; confirm.title = "Create your key first to confirm a purchase"; }
    return;
  }
  const rec = await api("/api/smart-checkout/recommend", { method: "POST", body: {} });
  const box = $("#shopRec");
  if (box && rec.ok && rec.data.recommendation) {
    const a = rec.data.recommendation;
    const recSrc = a.source === "gemini"
      ? `<span class="ai-src gem">✦ Suggested by Gemini <span class="m">${esc(a.model || "")}</span></span>`
      : `<span class="ai-src tpl">Template recommendation</span>`;
    box.innerHTML = `${recSrc}<p>${esc(a.text)}</p>`;
  }
}

async function confirmShop(btn) {
  if (!key()) {
    const hint = $("#shopHint");
    if (hint) hint.textContent = "Create your key first to confirm a purchase. The benefit math does not need a key.";
    return toast("Create your key first to confirm a purchase.", "err");
  }
  const sel = $("#shopContent input[name=shopPay]:checked");
  if (!sel) return toast("Select a payment option.", "err");
  btn.disabled = true;
  const prev = btn.textContent;
  btn.textContent = "Confirming purchase…";
  const r = await api("/api/smart-checkout/pay", { method: "POST", body: { optionId: sel.value, confirmedLegitimate: true } });
  btn.textContent = prev;
  btn.disabled = false;
  const c = r.data.charge;
  if (!c) { toast(esc(r.data.error), "err"); return; }
  if (c.status === "blocked") { toast(`⛔ ${esc(c.blockedReason)}`, "err"); $("#shopModal").hidden = true; return refresh(); }
  const benefit = r.data.benefits?.headline || "";
  const via = c.source === "paypal_sandbox"
    ? `PayPal order <span class="mono">${esc(c.orderId || "")}</span>`
    : `<b>Simulated</b>${c.simulatedReason ? `: ${esc(c.simulatedReason)}` : ""}`;
  toast(`Maison Vale Boutique charged ${money(c.amount)} with ${esc(r.data.option?.productName || sel.value)} (${via}). Benefit: <b>${esc(benefit)}</b>. Recognizer: ${esc(c.recognition?.headline || "")} — you confirmed this is legitimate, so no alert was raised.`, c.status === "completed" ? "ok" : "err");
  $("#shopModal").hidden = true;
  return refresh();
}

// ---------- guided demo for judges ----------
const GUIDE = [
  { id: "intro", title: "Smart Checkout, then the saved-card key", body: "This walkthrough uses the real demo: Smart Checkout benefits, a suspicious gym charge with an explanation, Lock, then Revoke. If PayPal sandbox credentials are missing, card saves and charges are labeled simulated. Nothing is locked or revoked until the step says so, and you can close this panel at any time." },
  { id: "checkout", title: "1 · Smart Checkout benefits", body: "Keyring computes airline miles, cash back, and the $0-fee transfer on the $2,450 dress. Cash back is the Best Value on dollar benefit. We will confirm the cash-back option (creating your key first if needed)." },
  { id: "alert", title: "2 · Anomaly alert and explanation", body: "Save cards at the three merchants, then let IronWorks Gym charge the $249 reactivation fee. Keyring's model scores it; an alert appears with Gemini's explanation or the labeled template fallback." },
  { id: "lock", title: "3 · Lock the gym card", body: "Lock is reversible. The next gym charge is blocked by Keyring before it reaches PayPal. The alert is marked handled." },
  { id: "revoke", title: "4 · Revoke StreamCo+ and read PayPal's answer", body: "Revoke deletes the saved card from that merchant's PayPal vault. A later charge with the deleted token should be refused by PayPal (403) when sandbox credentials are present. If this session is offline, the UI will say the proof is local/simulated." },
  { id: "done", title: "Done", body: "You saw Smart Checkout benefits, a scored anomaly with an explanation, Lock, and Revoke. Open any charge for the full recognizer, or Reset your demo to start over." },
];
let guideIndex = 0;
let guideBusy = false;

function renderGuide() {
  const step = GUIDE[guideIndex];
  $("#guideTitle").textContent = step.title;
  $("#guideBody").textContent = step.body;
  $("#guideSteps").innerHTML = GUIDE.filter((s) => s.id !== "intro").map((s, i) => {
    const n = i + 1;
    const cls = guideIndex > n ? "done" : guideIndex === n ? "current" : "";
    return `<li class="${cls}">${esc(s.title.replace(/^\d · /, ""))}</li>`;
  }).join("");
  $("#guideNext").textContent = guideIndex === 0 ? "Start" : guideIndex === GUIDE.length - 1 ? "Finish" : "Run this step";
  $("#guideClose").hidden = guideIndex === GUIDE.length - 1;
  $("#guide").hidden = false;
}

function guideStatus(html, kind = "") {
  const el = $("#guideStatus");
  el.hidden = false;
  el.className = `guide-status ${kind}`;
  el.innerHTML = html;
}

async function ensureKey() {
  if (key()) return;
  const r = await api("/api/keyring", { method: "POST" });
  if (!r.ok) throw new Error(r.data.error || "Could not create key");
  localStorage.setItem("keyring.key", r.data.key);
  localStorage.setItem("keyring.handle", r.data.handle);
  await loadStatus();
}

async function runGuideStep(id) {
  if (id === "intro") return;
  if (id === "checkout") {
    await ensureKey();
    await loadCheckoutPreview();
    const pay = await api("/api/smart-checkout/pay", { method: "POST", body: { optionId: "cashback", confirmedLegitimate: true } });
    if (!pay.data.charge) throw new Error(pay.data.error || "Smart checkout payment failed");
    const src = pay.data.charge.source === "paypal_sandbox" ? `PayPal order ${pay.data.charge.orderId}` : `labeled simulation${pay.data.charge.simulatedReason ? ": " + pay.data.charge.simulatedReason : ""}`;
    guideStatus(`Cash-back purchase completed (${esc(src)}). Benefit: <b>${esc(pay.data.benefits?.headline || "$500.00 cash back")}</b>. Best Value on dollar benefit is cash back; miles and the $0-fee transfer stay visible above.`, "ok");
    await refresh();
    return;
  }
  if (id === "alert") {
    await ensureKey();
    for (const mid of ["streamco", "beanbrew", "ironworks"]) {
      const r = await api(`/api/merchants/${mid}/save-card`, { method: "POST", body: { handle: handle() } });
      if (!r.ok) throw new Error(r.data.error || `Could not save ${mid}`);
    }
    await api("/api/merchants/streamco/charge", { method: "POST", body: { amount: 15.49, description: "Monthly renewal" } });
    const gym = await api("/api/merchants/ironworks/charge", { method: "POST", body: { amount: 249, description: "Reactivation fee" } });
    if (!gym.data.charge) throw new Error(gym.data.error || "Gym charge failed");
    let alert = null;
    for (let i = 0; i < 40; i++) {
      const list = await api("/api/key/alerts");
      alert = (list.data.alerts || []).find((a) => a.id === gym.data.alertId);
      if (alert && !alert.aiPending) break;
      await new Promise((r) => setTimeout(r, 400));
    }
    const src = alert?.ai?.source === "gemini" ? `Gemini (${alert.ai.model || "model"})` : "labeled template fallback";
    const expl = alert?.ai?.explanation || gym.data.charge.recognition?.headline || "";
    const offline = gym.data.charge.source === "simulated" ? " Gym charge is a labeled simulation (PayPal sandbox not used on this run)." : ` PayPal order ${gym.data.charge.orderId || ""}.`;
    guideStatus(`Gym $249 scored <b>${esc(gym.data.charge.recognition?.headline || "")}</b> and raised an alert. Explanation source: <b>${esc(src)}</b>. ${esc(expl)}${esc(offline)}`, "ok");
    await loadAlerts();
    await refresh();
    return;
  }
  if (id === "lock") {
    const cards = (await api("/api/key/cards")).data.cards || [];
    const gym = cards.find((c) => c.merchantId === "ironworks" && c.status !== "revoked");
    if (!gym) throw new Error("No gym card to lock");
    const locked = await api(`/api/key/cards/${gym.id}/lock`, { method: "POST", body: { confirm: true, locked: true } });
    if (!locked.ok) throw new Error(locked.data.error || "Lock failed");
    const blocked = await api("/api/merchants/ironworks/charge", { method: "POST", body: { amount: 249, description: "Retry after lock" } });
    guideStatus(`Gym card locked. Next charge: <b>${esc(blocked.data.charge?.status || "blocked")}</b>. ${esc(blocked.data.charge?.blockedReason || "")}`, "ok");
    await refresh();
    return;
  }
  if (id === "revoke") {
    const cards = (await api("/api/key/cards")).data.cards || [];
    const sc = cards.find((c) => c.merchantId === "streamco" && c.status !== "revoked");
    if (!sc) throw new Error("No StreamCo card to revoke");
    const intent = await api(`/api/key/cards/${sc.id}/revoke-intent`, { method: "POST" });
    if (!intent.ok) throw new Error(intent.data.error || "Revoke intent failed");
    const rv = await api(`/api/key/cards/${sc.id}/revoke`, { method: "POST", body: { intentId: intent.data.intent.id, confirm: true, acknowledgeSubscription: true } });
    if (!rv.ok) throw new Error(rv.data.error || "Revoke failed");
    const after = await api("/api/merchants/streamco/charge", { method: "POST", body: { amount: 15.49, description: "Renewal after revoke" } });
    const rej = after.data.charge?.paypalRejection;
    let proof;
    if (sc.source === "paypal_vault" && rej) {
      proof = `PayPal refused the deleted token: HTTP ${rej.httpStatus} ${rej.error || ""} (debug ${rej.debugId || "n/a"}). DELETE ${rv.data.deleteCall?.httpStatus}, GET afterwards ${rv.data.verifyCall?.httpStatus}.`;
    } else {
      proof = `Local/simulated revoke: this card was not a live PayPal vault token on this run, so there is no PayPal 403 debug id to show. Keyring still blocked the next charge (${after.data.charge?.status || "blocked"}).`;
    }
    guideStatus(`StreamCo+ card revoked. ${esc(proof)}`, "ok");
    await refresh();
    return;
  }
}

function startGuidedDemo() {
  guideIndex = 0;
  $("#guideStatus").hidden = true;
  renderGuide();
}

async function advanceGuidedDemo() {
  if (guideBusy) return;
  if (guideIndex === GUIDE.length - 1) { $("#guide").hidden = true; return; }
  guideBusy = true;
  $("#guideNext").disabled = true;
  try {
    if (guideIndex === 0) { guideIndex = 1; renderGuide(); return; }
    await runGuideStep(GUIDE[guideIndex].id);
    guideIndex += 1;
    renderGuide();
  } catch (e) {
    guideStatus(esc(e.message || String(e)), "err");
  } finally {
    guideBusy = false;
    $("#guideNext").disabled = false;
  }
}

document.addEventListener("click", async (e) => {
  const t = e.target.closest("button,[data-charge-id],[data-close]");
  if (!t) return;
  if (t.matches("[data-close]")) { $("#drawer").hidden = true; $("#modal").hidden = true; const sm = $("#shopModal"); if (sm) sm.hidden = true; return; }
  if (t.id === "bell" || t.matches("[data-open-alerts]")) return openAlerts();
  if (t.id === "enableNotif") { if ("Notification" in window) await Notification.requestPermission(); return renderBell(); }
  if (t.dataset.hideBanner) { hideBanner(t.dataset.hideBanner); return renderBanner(); }
  if (t.dataset.dismiss) {
    const r = await api(`/api/key/alerts/${t.dataset.dismiss}/dismiss`, { method: "POST" });
    if (r.ok) { upsertAlert(r.data.alert); renderAlerts(); toast(`Marked as you: ${esc(r.data.alert.merchantName)} ${money(r.data.alert.amount)}. Your card was not changed.`, "ok"); }
    else toast(esc(r.data.error), "err");
    return;
  }
  if (t.id === "openShop") return openShop();
  if (t.id === "confirmShop") return confirmShop(t);
  if (t.id === "createKey") {
    const r = await api("/api/keyring", { method: "POST" });
    if (!r.ok) return toast(esc(r.data.error), "err");
    localStorage.setItem("keyring.key", r.data.key); localStorage.setItem("keyring.handle", r.data.handle);
    toast(`Key created. Handle <code>${esc(r.data.handle)}</code>. The secret is stored only in this browser.`, "ok");
    await loadStatus(); await refresh(); await loadAlerts({ initial: true }); connectStream(); return;
  }
  if (t.id === "guidedDemo") return startGuidedDemo();
  if (t.id === "guideNext") return advanceGuidedDemo();
  if (t.id === "guideClose") { $("#guide").hidden = true; return; }
  if (t.id === "reset") { if (!confirm("Reset YOUR demo? This deletes this session's sandbox vault tokens and local data. Other visitors are not affected.")) return; await api("/api/demo/reset", { method: "POST" }); localStorage.clear(); sessionStorage.removeItem("keyring.hiddenBanners"); if (streamCtl) streamCtl.abort(); streamCtl = null; alerts = []; seenAlerts.clear(); $("#drawer").hidden = true; $("#modal").hidden = true; const smR = $("#shopModal"); if (smR) smR.hidden = true; $("#toast").hidden = true; await loadStatus(); await refresh(); renderAlerts(); await loadCheckoutPreview(); return; }
  if (t.id === "verify") { t.disabled = true; const r = await api("/api/key/verify", { method: "POST" }); t.disabled = false; toast(r.ok ? "Checked each merchant's PayPal vault." : esc(r.data.error), r.ok ? "ok" : "err"); return refresh(); }
  if (t.dataset.save) {
    t.disabled = true; t.textContent = "Saving with PayPal vault…";
    const r = await api(`/api/merchants/${t.dataset.save}/save-card`, { method: "POST", body: { handle: handle() } });
    renderMerchants();
    if (!r.ok) toast(esc(r.data.error), "err");
    else toast(r.data.reused ? "This merchant already has an active saved card." : `Saved ${esc(r.data.card.brand)} •••• ${esc(r.data.card.last4)} at ${esc(t.closest(".merchant").querySelector("b").textContent)}. ${r.data.card.source === "paypal_vault" ? `PayPal vault token <span class="mono">${esc(r.data.card.paymentTokenId)}</span>` : `<b>Simulated</b>: ${esc(r.data.card.simulatedReason)}`}`, "ok");
    return refresh();
  }
  if (t.dataset.charge) {
    const m = status.merchants.find((x) => x.id === t.dataset.charge); const p = m.presets[Number(t.dataset.i)];
    t.disabled = true;
    const r = await api(`/api/merchants/${m.id}/charge`, { method: "POST", body: { amount: p.amount, description: p.label } });
    t.disabled = false;
    const c = r.data.charge;
    if (!c) toast(esc(r.data.error), "err");
    else if (c.status === "blocked") toast(`⛔ ${esc(c.blockedReason)}`, "err");
    else toast(`${esc(m.name)} charged ${money(c.amount)}: ${esc(c.status)}${c.orderId ? ` · PayPal order <span class="mono">${esc(c.orderId)}</span>` : ""}. Recognizer: <b>${esc(c.recognition.headline)}</b>${r.data.alertId ? " · ⚠ Keyring raised an alert" : ""}`, c.status === "completed" ? "ok" : "err");
    return refresh();
  }
  if (t.dataset.q) { $("#askInput").value = t.dataset.q; return ask($("#askForm").dataset.charge, t.dataset.q); }
  if (t.dataset.lock) return lockCard(t.dataset.lock, t.dataset.locked === "true");
  if (t.dataset.revoke) return revokeCard(t.dataset.revoke);
  if (t.dataset.chargeId) return openCharge(t.dataset.chargeId);
});

document.addEventListener("submit", (e) => {
  if (e.target.id !== "askForm") return;
  e.preventDefault();
  ask(e.target.dataset.charge, $("#askInput").value);
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  $("#drawer").hidden = true;
  $("#modal").hidden = true;
  const sm = $("#shopModal"); if (sm) sm.hidden = true;
  const g = $("#guide"); if (g) g.hidden = true;
});

await loadStatus();
await loadCheckoutPreview();
await refresh();
await loadAlerts({ initial: true });
connectStream();
