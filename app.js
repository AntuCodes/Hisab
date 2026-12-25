'use strict';
const $ = (s, e = document) => e.querySelector(s), $$ = (s, e = document) => [...e.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const CATS = ['Food', 'Groceries', 'Rent', 'Utilities', 'Travel', 'Transport', 'Entertainment', 'Shopping', 'Health', 'Other', 'Payment'];
const CURS = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'THB', 'JPY', 'AUD', 'CAD', 'CHF', 'CNY', 'HKD', 'IDR', 'MYR', 'NZD', 'LKR', 'NPR', 'VND'];
let S, KEY = null, SALT = null, view = { tab: 'home', gid: null, q: '' };

/* ---------- storage (IndexedDB, optional AES-GCM) ---------- */
const db = new Promise((ok, no) => { const r = indexedDB.open('hisaab', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const idb = async (mode, fn) => { const d = await db; return new Promise((ok, no) => { const t = d.transaction('kv', mode), r = fn(t.objectStore('kv')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); }); };
const derive = async (pin, salt) => crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const channel = 'BroadcastChannel' in self ? new BroadcastChannel('hisaab') : null;
let chain = Promise.resolve();
function save() {
  chain = chain.then(async () => {
    let rec = { data: S };
    if (KEY) { const iv = crypto.getRandomValues(new Uint8Array(12)); rec = { salt: SALT, iv, enc: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, KEY, new TextEncoder().encode(JSON.stringify(S))) }; }
    await idb('readwrite', s => s.put(rec, 'state'));
    channel?.postMessage(1);
    push();
  }).catch(e => alert('Could not save: ' + (e?.message || e)));
  return chain;
}
if (channel) channel.onmessage = () => location.reload();

/* ---------- money maths (integer paise) ---------- */
const P = v => Math.round((parseFloat(v) || 0) * 100);
const money = (c, cur = S.base) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur }).format(c / 100);
function allocate(total, weights) {
  const ids = Object.keys(weights).filter(k => weights[k] > 0), sum = ids.reduce((a, k) => a + weights[k], 0), out = {};
  if (!sum) return out;
  const raw = ids.map(k => { const x = total * weights[k] / sum; out[k] = Math.floor(x); return [k, x - out[k]]; }).sort((a, b) => b[1] - a[1]);
  let left = total - ids.reduce((a, k) => a + out[k], 0);
  for (let i = 0; left > 0; i++, left--) out[raw[i % raw.length][0]]++;
  return out;
}
const live = gid => S.expenses.filter(e => !e.deleted && (!gid || e.gid === gid));
function nets(list) { const n = {}; for (const e of list) { for (const k in e.payers) n[k] = (n[k] || 0) + e.payers[k]; for (const k in e.shares) n[k] = (n[k] || 0) - e.shares[k]; } return n; }
function match(n) {
  const pos = [], neg = [], out = [];
  for (const k in n) if (n[k] > 0) pos.push([k, n[k]]); else if (n[k] < 0) neg.push([k, -n[k]]);
  while (pos.length && neg.length) {
    pos.sort((a, b) => b[1] - a[1]); neg.sort((a, b) => b[1] - a[1]);
    const v = Math.min(pos[0][1], neg[0][1]);
    out.push({ from: neg[0][0], to: pos[0][0], amt: v });
    if (!(pos[0][1] -= v)) pos.shift();
    if (!(neg[0][1] -= v)) neg.shift();
  }
  return out;
}
function debts(g) {
  if (g.simplify) return match(nets(live(g.id)));
  const m = {};
  for (const e of live(g.id)) for (const d of match(nets([e]))) { const [a, b] = [d.from, d.to].sort(); m[a + '|' + b] = (m[a + '|' + b] || 0) + (d.from === a ? d.amt : -d.amt); }
  return Object.entries(m).filter(x => x[1]).map(([k, v]) => { const [a, b] = k.split('|'); return v > 0 ? { from: a, to: b, amt: v } : { from: b, to: a, amt: -v }; });
}
const allDebts = () => S.groups.flatMap(g => debts(g).map(d => ({ ...d, gid: g.id })));
function friendBal() { const b = {}; for (const d of allDebts()) { if (d.to === S.me) b[d.from] = (b[d.from] || 0) + d.amt; if (d.from === S.me) b[d.to] = (b[d.to] || 0) - d.amt; } return b; }

/* ---------- helpers ---------- */
const name = id => { if (id === S.me) return 'You'; const p = S.people[id]; if (!p) return 'Unknown'; return p.user && Object.values(S.people).some(x => x !== p && x.name === p.name) ? `${p.name} (@${short(p.user)})` : p.name; };
const clean = u => String(u).trim().replace(/^@/, '').toLowerCase();
const badBase = u => /^[a-z0-9_.]{3,20}$/.test(u) ? '' : 'Username needs 3-20 letters, numbers, _ or .';
const badUser = u => /^[a-z0-9_.]{3,20}#[a-z0-9]{16}$/.test(u) ? '' : 'Enter the full ID, like rahul#k7m2qx9d4hjt6wpa';
const tagged = u => u + '#' + [...crypto.getRandomValues(new Uint8Array(16))].map(x => 'abcdefghjkmnpqrstuvwxyz23456789x'[x % 32]).join('');
const base = u => u.split('#')[0], short = u => u.replace(/(#.{4}).+/, '$1…');
const byUser = u => Object.values(S.people).find(p => p.user === u);
const group = id => S.groups.find(g => g.id === id);
const members = g => g.id === 'direct' ? Object.keys(S.people) : g.members;
const log = t => { S.log.unshift({ t: Date.now(), text: t }); S.log.length = Math.min(S.log.length, 1000); };
const opts = (list, sel) => list.map(x => { const [v, l] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(l)}</option>`; }).join('');
const balText = v => v > 0 ? `<b class="pill pos">gets ${money(v)}</b>` : v < 0 ? `<b class="pill neg">owes ${money(-v)}</b>` : '<span class="muted">✅ settled</span>';
function toast(t) { const d = $('#toast'); d.textContent = t; d.className = 'show'; setTimeout(() => d.className = '', 2200); }
function modal(title, html, onSave, extra) {
  const d = $('#dlg');
  d.innerHTML = `<form><header><h2>${esc(title)}</h2><button type="button" class="ghost" data-x>✕</button></header>${html}<p class="err"></p>${onSave ? '<button class="primary">Save</button>' : ''}</form>`;
  $('[data-x]', d).onclick = () => d.close();
  $('form', d).onsubmit = async ev => { ev.preventDefault(); const err = await onSave?.(ev.target); if (err) $('.err', d).textContent = err; else { d.close(); render(); } };
  if (!d.open) d.showModal();
  extra?.($('form', d));
}
function download(fname, text, type = 'application/json') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = fname; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
function pickFile(cb) { const i = document.createElement('input'); i.type = 'file'; i.accept = '.json,application/json'; i.onchange = async () => { try { cb(JSON.parse(await i.files[0].text())); } catch { alert('That file could not be read.'); } }; i.click(); }

/* ---------- views ---------- */
const ICONS = { Food: '🍕', Groceries: '🛒', Rent: '🏠', Utilities: '💡', Travel: '✈️', Transport: '🚕', Entertainment: '🎬', Shopping: '🛍️', Health: '💊', Other: '✨', Payment: '🤝' };
const avatar = n => `<span class="avatar" style="--h:${[...n].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % 360}">${esc(n[0] || '?')}</span>`;
function expRow(e) {
  const mine = (e.payers[S.me] || 0) - (e.shares[S.me] || 0);
  const who = Object.keys(e.payers).map(name).join(', ');
  const sub = e.cat === 'Payment' ? `${who} paid ${Object.keys(e.shares).map(name).join(', ')}` : `${who} paid ${money(e.amt)}`;
  return `<button class="row" data-a="exp" data-id="${e.id}"><span class="emoji">${ICONS[e.cat] || '✨'}</span><span class="grow"><b>${esc(e.desc)}</b><small>${esc(sub)}</small><small>${new Date(e.date + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · ${esc(group(e.gid)?.name)}${e.repeat ? ' · ↻ ' + e.repeat : ''}${e.receipt ? ' · 📎' : ''}</small></span><span class="amt ${mine > 0 ? 'pos' : mine < 0 ? 'neg' : 'muted'}"><small>${mine > 0 ? 'you lent' : mine < 0 ? 'you borrowed' : 'not yours'}</small>${mine ? money(Math.abs(mine)) : '–'}</span></button>`;
}
function expList(gid) {
  const q = view.q.toLowerCase();
  const l = live(gid).filter(e => !q || [e.desc, e.cat, e.note, e.date, group(e.gid)?.name, ...Object.keys(e.shares).map(name)].join(' ').toLowerCase().includes(q)).sort((a, b) => b.date.localeCompare(a.date) || b.upd - a.upd);
  return l.length ? l.map(expRow).join('') : '<p class="empty">🧾 Nothing to split yet.<br>Chai, cab or dinner? Add the first one!</p>';
}
const search = () => `<input id="q" type="search" placeholder="Search expenses, notes, people, dates" value="${esc(view.q)}">`;
const debtRow = d => `<div class="row">${avatar(S.people[d.from]?.name || '?')}<span class="grow">${esc(name(d.from))} → ${esc(name(d.to))}<small>${esc(group(d.gid)?.name)}</small></span><b>${money(d.amt)}</b><button data-a="settle" data-g="${d.gid}" data-f="${d.from}" data-t="${d.to}" data-v="${d.amt}">Settle</button></div>`;

const VIEWS = {
  home() {
    const b = Object.values(friendBal()), owed = b.filter(v => v > 0).reduce((a, v) => a + v, 0), owe = 0 - b.filter(v => v < 0).reduce((a, v) => a + v, 0);
    const d = allDebts().filter(x => x.from === S.me || x.to === S.me);
    return `<section class="hero"><small>Hey ${esc(S.people[S.me].first || S.people[S.me].name)} 👋 ${owed > owe ? "your gang owes you" : owe > owed ? "time to pay up" : "you're all square"}</small><h1>${money(Math.abs(owed - owe))}</h1><div><span>You get back <b>${money(owed)}</b></span><span>You owe <b>${money(owe)}</b></span></div></section>${d.length ? '<h3>To settle</h3><div class="card">' + d.map(debtRow).join('') + '</div>' : ''}<h3>All expenses</h3>${search()}<div class="card" id="list">${expList()}</div>`;
  },
  groups() {
    if (view.gid && group(view.gid)) return VIEWS.group(group(view.gid));
    return `<div class="bar"><h3>Groups</h3><span><button data-a="import">Import shared</button> <button data-a="newgroup">＋ Group</button></span></div><div class="card">${S.groups.map(g => `<button class="row" data-a="open" data-id="${g.id}">${avatar(g.name)}<span class="grow"><b>${esc(g.name)}</b><span class="stack">${members(g).slice(0, 5).map(i => avatar(S.people[i]?.name || '?')).join('')}</span></span>${balText(nets(live(g.id))[S.me] || 0)}</button>`).join('')}</div>`;
  },
  group(g) {
    const n = nets(live(g.id)), d = debts(g).map(x => ({ ...x, gid: g.id }));
    return `<div class="bar"><button data-a="back">← Groups</button><span>${g.id === 'direct' ? '' : `<button data-a="invite">Invite</button> <button data-a="editgroup">Edit</button> <button data-a="share">File</button> `}<button data-a="csv">CSV</button></span></div><h2>${esc(g.name)}</h2>${g.sync ? '<small id="live"></small>' : ''}<label class="check"><input type="checkbox" id="simp" ${g.simplify ? 'checked' : ''}> Simplify debts (fewest payments)</label><h3>Balances</h3><div class="card">${members(g).map(m => `<div class="row">${avatar(S.people[m]?.name || '?')}<span class="grow"><b>${esc(name(m))}</b></span>${balText(n[m] || 0)}</div>`).join('')}</div>${d.length ? '<h3>Who pays whom</h3><div class="card">' + d.map(debtRow).join('') + '</div>' : ''}<h3>Expenses</h3>${search()}<div class="card" id="list">${expList(g.id)}</div>`;
  },
  friends() {
    const b = friendBal(), f = Object.values(S.people).filter(p => p.id !== S.me);
    return `<div class="bar"><h3>Friends</h3><button data-a="person">＋ Friend</button></div><p class="muted">Adding a name here does not connect their phone. To share expenses live, open a group, tap Invite and send the link.</p><div class="card">${f.length ? f.map(p => `<div class="row">${avatar(p.name)}<button class="grow link" data-a="person" data-id="${p.id}"><b>${esc(p.name)}</b><small>${p.user ? '@' + esc(p.user) : 'tap to add username'}${p.upi ? ' · ' + esc(p.upi) : ''}</small></button>${b[p.id] ? (b[p.id] > 0 ? `<b class="pos">owes you ${money(b[p.id])}</b><button data-a="remind" data-id="${p.id}">Remind</button>` : `<b class="neg">you owe ${money(-b[p.id])}</b>`) : '<span class="muted">settled</span>'}</div>`).join('') : '<p class="empty">Add your first friend.</p>'}</div>`;
  },
  stats() {
    const l = live().filter(e => e.cat !== 'Payment');
    const by = fn => { const m = {}; for (const e of l) if (e.shares[S.me]) m[fn(e)] = (m[fn(e)] || 0) + e.shares[S.me]; return Object.entries(m); };
    const bars = d => { const max = Math.max(...d.map(x => x[1]), 1); return d.length ? d.map(([k, v]) => `<div class="stat"><div class="bar"><span>${esc(k)}</span><b>${money(v)}</b></div><i style="width:${v / max * 100}%"></i></div>`).join('') : '<p class="empty">No data yet.</p>'; };
    return `<h3>Your share by category</h3><div class="card pad">${bars(by(e => e.cat).sort((a, b) => b[1] - a[1]))}</div><h3>By month</h3><div class="card pad">${bars(by(e => e.date.slice(0, 7)).sort((a, b) => b[0].localeCompare(a[0])))}</div>`;
  },
  more() {
    return `<h3>Profile</h3><div class="card"><button class="row" data-a="person" data-id="${S.me}">Your name and UPI ID: ${esc(S.people[S.me].name)}</button><button class="row" data-a="copyid"><span class="grow">Copy my ID<small>${esc(S.people[S.me].user)}</small></span></button><div class="row"><span class="grow">Home currency</span><select id="base" ${S.expenses.length ? 'disabled' : ''}>${opts(CURS, S.base)}</select></div><button class="row" data-a="pin">${KEY ? 'Change or remove PIN' : 'Set a PIN (encrypts your data)'}</button>${KEY ? '<button class="row" data-a="lock">Lock now</button>' : ''}</div><h3>Your data</h3><div class="card"><button class="row" data-a="backup">Download full backup</button><button class="row" data-a="restore">Restore backup</button><button class="row" data-a="csv">Export all as CSV</button><button class="row" data-a="import">Import a friend's shared group</button><button class="row neg" data-a="wipe">Erase everything on this device</button></div><p class="muted">Data lives only in this browser. Clearing site data deletes it, so download a backup now and then.</p><h3>Activity</h3><div class="card">${S.log.slice(0, 100).map(x => `<div class="row"><span class="grow">${esc(x.text)}<small>${new Date(x.t).toLocaleString('en-IN')}</small></span></div>`).join('') || '<p class="empty">Nothing yet.</p>'}</div>`;
  }
};
function render() {
  $('#main').innerHTML = VIEWS[view.tab]();
  $$('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === view.tab));
  const q = $('#q'); if (q) q.oninput = () => { view.q = q.value; $('#list').innerHTML = expList(view.tab === 'groups' ? view.gid : null); };
  status();
  const s = $('#simp'); if (s) s.onchange = () => { const g = group(view.gid); g.simplify = s.checked; g.upd = Date.now(); save(); render(); };
  const c = $('#base'); if (c) c.onchange = () => { S.base = c.value; save(); render(); };
}

/* ---------- expense form ---------- */
function expenseForm(old, preset) {
  const e = old || { id: uid(), gid: preset || S.groups.find(g => g.id !== 'direct')?.id || 'direct', desc: '', orig: 0, cur: S.base, rate: 1, cat: 'Food', date: today(), type: 'equal', vals: {}, items: [], note: '', repeat: '', receipt: '' };
  if (Object.keys(S.people).length < 2) return alert('Invite a friend to a group first.');
  const payers = old ? Object.keys(e.opay) : [S.me];
  let items = structuredClone(e.items || []), receipt = e.receipt;
  modal(old ? 'Edit expense' : 'Add expense', `
  <label>Group<select name="gid">${opts(S.groups.map(g => [g.id, g.id === 'direct' ? 'Non-group (this device only)' : g.name]), e.gid)}</select></label>
  <label>Description<input name="desc" required maxlength="120" value="${esc(e.desc)}"></label>
  <div class="two"><label>Amount<input name="amt" type="number" step="0.01" min="0.01" required inputmode="decimal" value="${e.orig ? e.orig / 100 : ''}"></label><label>Currency<select name="cur">${opts(CURS, e.cur)}</select></label></div>
  <div class="two" id="fx"><label>1 unit = ? ${S.base}<input name="rate" type="number" step="any" min="0" value="${e.rate}"></label><button type="button" id="getrate">Fetch today's rate</button></div>
  <div class="two"><label>Category<select name="cat">${opts(CATS, e.cat)}</select></label><label>Date<input name="date" type="date" required value="${e.date}"></label></div>
  <label>Paid by<select name="payer">${opts([...Object.keys(S.people).map(i => [i, name(i)]), ['*', 'Multiple people']], payers.length > 1 ? '*' : payers[0])}</select></label><div id="payers"></div>
  <label>Split<select name="type">${opts([['equal', 'Equally'], ['exact', 'Exact amounts'], ['percent', 'By percentage'], ['shares', 'By shares'], ['adjust', 'Equal + adjustments'], ['items', 'Itemized bill']], e.type)}</select></label><div id="split"></div>
  <label class="check"><input type="checkbox" name="mkdef"> Make this the group's default split</label>
  <label>Repeat<select name="repeat">${opts([['', 'Never'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']], e.repeat)}</select></label>
  <label>Note / comments<textarea name="note" maxlength="1000">${esc(e.note)}</textarea></label>
  <label>Receipt photo<input type="file" id="file" accept="image/*"></label><div id="rc"></div>
  ${old ? '<button type="button" class="neg" id="del">Delete expense</button>' : ''}`,
  f => {
    const g = group(f.gid.value), orig = P(f.amt.value), cur = f.cur.value, rate = cur === S.base ? 1 : parseFloat(f.rate.value), type = f.type.value;
    if (orig <= 0) return 'Enter an amount.';
    if (!(rate > 0)) return 'Enter the exchange rate.';
    let opay = {};
    if (f.payer.value === '*') { $$('#payers input', f).forEach(i => { if (P(i.value)) opay[i.dataset.id] = P(i.value); }); if (Object.values(opay).reduce((a, b) => a + b, 0) !== orig) return 'Payer amounts must add up to the total.'; }
    else if (members(g).includes(f.payer.value)) opay[f.payer.value] = orig; else return 'The payer is not in this group.';
    const vals = {}; let w = {};
    if (type === 'items') {
      if (!items.length) return 'Add at least one item.';
      let sum = 0;
      for (const it of items) { if (!(it.price > 0) || !it.who.length) return 'Each item needs a price and at least one person.'; sum += it.price; const a = allocate(it.price, Object.fromEntries(it.who.map(k => [k, 1]))); for (const k in a) w[k] = (w[k] || 0) + a[k]; }
      if (sum > orig * 1.5 || sum < orig * 0.5) return 'Items are too far from the total. Please check.';
    } else {
      $$('#split [data-id]', f).forEach(i => vals[i.dataset.id] = i.type === 'checkbox' ? +i.checked : parseFloat(i.value) || 0);
      const total = Object.values(vals).reduce((a, b) => a + b, 0);
      if (type === 'equal' || type === 'shares') w = vals;
      if (type === 'percent') { if (Math.abs(total - 100) > 0.011) return 'Percentages must total 100.'; w = vals; }
      if (type === 'exact') { for (const k in vals) w[k] = P(vals[k]); if (Object.values(w).reduce((a, b) => a + b, 0) !== orig) return 'Exact amounts must add up to the total.'; }
      if (type === 'adjust') { const ids = Object.keys(vals), adj = ids.reduce((a, k) => a + P(vals[k]), 0), eq = allocate(orig - adj, Object.fromEntries(ids.map(k => [k, 1]))); if (orig < adj) return 'Adjustments exceed the total.'; for (const k of ids) { w[k] = (eq[k] || 0) + P(vals[k]); if (w[k] < 0) return 'A share became negative.'; } }
    }
    const amt = Math.round(orig * rate), shares = allocate(amt, w);
    if (!Object.keys(shares).length) return 'Choose who to split with.';
    const n = { id: e.id, gid: g.id, desc: f.desc.value.trim(), orig, cur, rate, amt, cat: f.cat.value, date: f.date.value, type, vals, items: type === 'items' ? items : [], opay, payers: allocate(amt, opay), shares, repeat: f.repeat.value, note: f.note.value, receipt, upd: Date.now() };
    if (f.mkdef.checked && type !== 'items' && type !== 'exact') { g.def = { type, vals }; g.upd = Date.now(); }
    S.expenses = S.expenses.filter(x => x.id !== n.id).concat(n);
    log(`${old ? 'Edited' : 'Added'} "${n.desc}" (${money(amt)})`);
    recur(); save();
  },
  f => {
    const g = () => group(f.gid.value);
    const fx = () => $('#fx', f).hidden = f.cur.value === S.base;
    const payerUI = () => $('#payers', f).innerHTML = f.payer.value === '*' ? members(g()).map(m => `<label class="line"><span>${esc(name(m))}</span><input type="number" step="0.01" min="0" data-id="${m}" value="${e.opay?.[m] ? e.opay[m] / 100 : ''}"></label>`).join('') : '';
    const splitUI = () => {
      const t = f.type.value, m = members(g()), box = $('#split', f);
      if (t !== 'items') {
        const src = e.type === t && e.gid === g().id && old ? e.vals : g().def?.type === t ? g().def.vals : null;
        box.innerHTML = m.map(i => t === 'equal' ? `<label class="check"><input type="checkbox" data-id="${i}" ${!src || src[i] ? 'checked' : ''}> ${esc(name(i))}</label>` : `<label class="line"><span>${esc(name(i))}</span><input type="number" step="any" data-id="${i}" value="${src ? src[i] || 0 : t === 'shares' ? 1 : ''}" placeholder="0"></label>`).join('');
        return;
      }
      box.innerHTML = items.map((it, n) => `<div class="item" data-n="${n}"><div class="two"><input placeholder="Item" value="${esc(it.name)}" data-k="name"><input type="number" step="0.01" placeholder="Price" value="${it.price ? it.price / 100 : ''}" data-k="price"><button type="button" data-k="rm">✕</button></div>${m.map(i => `<label class="chip"><input type="checkbox" value="${i}" ${it.who.includes(i) ? 'checked' : ''}> ${esc(name(i))}</label>`).join('')}</div>`).join('') + '<button type="button" id="additem">＋ Item</button><small class="muted">Tax, tip and discounts (total minus items) are shared in proportion.</small>';
      $('#additem', box).onclick = () => { items.push({ name: '', price: 0, who: [...m] }); splitUI(); };
      $$('.item', box).forEach(d => { const it = items[d.dataset.n]; d.oninput = d.onchange = () => { it.name = $('[data-k=name]', d).value; it.price = P($('[data-k=price]', d).value); it.who = $$('[type=checkbox]:checked', d).map(c => c.value); }; $('[data-k=rm]', d).onclick = () => { items.splice(d.dataset.n, 1); splitUI(); }; });
    };
    const rc = () => { $('#rc', f).innerHTML = receipt ? `<img class="receipt" src="${receipt}" alt="receipt"><div class="two"><button type="button" id="ocr">Scan into items</button><button type="button" id="rmrc">Remove photo</button></div>` : ''; if (!receipt) return; $('#rmrc', f).onclick = () => { receipt = ''; rc(); }; $('#ocr', f).onclick = ev => scan(ev.target); };
    async function scan(btn) {
      btn.disabled = true; btn.textContent = 'Scanning on your device…';
      try {
        if (!self.Tesseract) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js'; s.onload = ok; s.onerror = no; document.head.append(s); });
        const { data } = await Tesseract.recognize(receipt, 'eng');
        const found = [];
        for (const line of data.text.split('\n')) { const x = line.match(/^(.*?[A-Za-z].*?)[\s:₹$]+([\d,]+\.\d{2})\s*$/); if (x && !/total|tax|gst|change|cash|balance|amount/i.test(x[1])) found.push({ name: x[1].trim(), price: P(x[2].replace(/,/g, '')), who: [...members(g())] }); }
        if (!found.length) alert('No item prices found. Try a sharper photo or add items by hand.');
        else { items = found; f.type.value = 'items'; if (!f.amt.value) f.amt.value = found.reduce((a, i) => a + i.price, 0) / 100; splitUI(); toast('Check the scanned items and total'); }
      } catch { alert('Scanning needs internet the first time. Please try again.'); }
      btn.disabled = false; btn.textContent = 'Scan into items';
    }
    $('#file', f).onchange = async ev => { const file = ev.target.files[0]; if (!file) return; try { const img = await createImageBitmap(file), k = Math.min(1, 1400 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); receipt = c.toDataURL('image/jpeg', 0.7); rc(); } catch { alert('Could not open that image.'); } };
    $('#getrate', f).onclick = async () => { try { const r = await (await fetch(`https://api.frankfurter.app/latest?from=${f.cur.value}&to=${S.base}`)).json(); if (!r.rates?.[S.base]) throw 0; f.rate.value = r.rates[S.base]; } catch { alert('Rate not available. Type it in.'); } };
    f.cur.onchange = () => { f.rate.value = f.cur.value === S.base ? 1 : ''; fx(); };
    f.gid.onchange = () => { const d = g().def; if (d) f.type.value = d.type; items = []; payerUI(); splitUI(); };
    f.payer.onchange = payerUI; f.type.onchange = splitUI;
    if (!old && g().def) f.type.value = g().def.type;
    fx(); payerUI(); splitUI(); rc();
    if (old) $('#del', f).onclick = () => { if (!confirm('Delete this expense?')) return; Object.assign(old, { deleted: true, receipt: '', repeat: '', upd: Date.now() }); log(`Deleted "${old.desc}"`); save(); $('#dlg').close(); render(); };
  });
}

/* ---------- recurring ---------- */
function nextDate(d, how, day) {
  const x = new Date(d + 'T00:00Z');
  if (how === 'weekly') x.setUTCDate(x.getUTCDate() + 7);
  else { const m = x.getUTCMonth() + (how === 'monthly' ? 1 : 12), last = new Date(Date.UTC(x.getUTCFullYear(), m + 1, 0)).getUTCDate(); x.setUTCFullYear(x.getUTCFullYear(), m, Math.min(day, last)); }
  return x.toISOString().slice(0, 10);
}
function recur() {
  let made = 0;
  for (let i = 0; i < S.expenses.length; i++) {
    const e = S.expenses[i]; if (!e.repeat || e.deleted) continue;
    const day = e.day || +e.date.slice(8), d = nextDate(e.date, e.repeat, day);
    if (d > today()) continue;
    const root = e.id.split('_')[0], id = root + '_' + d;
    if (!S.expenses.some(x => x.id === id)) { S.expenses.push({ ...structuredClone(e), id, date: d, day, receipt: '', upd: Date.now() }); made++; }
    e.repeat = ''; e.upd = Date.now();
  }
  return made;
}

/* ---------- people, groups, settling ---------- */
const nameFields = p => { const [a = '', ...b] = (p.name || '').split(' '); return `<label>First name<input name="fn" required maxlength="20" value="${esc(p.first || a)}"></label><label>Last name<input name="ln" required maxlength="20" value="${esc(p.last || b.join(' '))}"></label>`; };
const readName = f => { const first = f.fn.value.trim(), last = f.ln.value.trim(); return first && last ? { first, last, name: `${first} ${last}`, named: Date.now() } : null; };
function personForm(id) {
  const p = S.people[id] || { id: uid(), name: '', upi: '' };
  const used = S.expenses.some(e => !e.deleted && (e.shares[id] !== undefined || e.payers[id] !== undefined)) || S.groups.some(g => g.members.includes(id));
  modal(S.people[id] ? 'Edit person' : 'Add friend', `${nameFields(p)}<label>Username<input name="un" required maxlength="37" autocapitalize="none" value="${esc(p.user)}" ${id === S.me ? 'readonly' : ''}></label><label>UPI ID (optional)<input name="u" maxlength="80" value="${esc(p.upi)}"></label>${S.people[id] && id !== S.me && !used ? '<button type="button" class="neg" id="rm">Remove friend</button>' : ''}`,
    f => { const nm = readName(f); if (!nm) return 'Enter first and last name.'; const un = clean(f.un.value); if (badUser(un)) return badUser(un); if (byUser(un) && byUser(un).id !== p.id) return 'That username is already taken by someone in your list.'; S.people[p.id] = { ...p, user: un, ...nm, upi: f.u.value.trim() }; save(); },
    f => { const r = $('#rm', f); if (r) r.onclick = () => { delete S.people[id]; save(); $('#dlg').close(); render(); }; });
}
function groupForm(g) {
  const others = Object.values(S.people).filter(p => p.id !== S.me);
  modal(g ? 'Edit group' : 'New group', `<label>Group name<input name="n" required maxlength="40" value="${esc(g?.name)}"></label><p>Members (you are included)</p>${others.map(p => `<label class="check"><input type="checkbox" name="m" value="${p.id}" ${g?.members.includes(p.id) ? 'checked' : ''}> ${esc(p.name)}${p.user ? ' <span class="muted">@' + esc(short(p.user)) + '</span>' : ''}</label>`).join('')}<label>Optional: add by full ID. Or just save and share the link<input name="x" placeholder="Paste full IDs: asha#…, ravi#…" autocapitalize="none"></label>${g ? '<button type="button" class="neg" id="rm">Delete group</button>' : ''}`,
    f => {
      const ids = $$('[name=m]:checked', f).map(i => i.value);
      const typed = [...new Set(f.x.value.split(',').map(clean).filter(Boolean))];
      for (const u of typed) { if (badUser(u)) return `@${u}: ${badUser(u)}`; if (u === S.people[S.me].user) return 'You are already in the group.'; }
      for (const u of typed) { let p = byUser(u); if (!p) { const id = uid(); p = S.people[id] = { id, name: base(u), user: u, upi: '' }; } if (!ids.includes(p.id)) ids.push(p.id); }
      if (!f.n.value.trim()) return 'Enter a group name.';
      if (g && live(g.id).some(e => [...Object.keys(e.shares), ...Object.keys(e.payers)].some(k => k !== S.me && !ids.includes(k)))) return 'Someone with expenses here cannot be removed.';
      const n = { id: g?.id || uid(), name: f.n.value.trim(), members: [S.me, ...ids], simplify: g ? g.simplify : true, def: g?.def || null, upd: Date.now() };
      if (g) Object.assign(g, n); else { S.groups.push(n); view.gid = n.id; }
      log(`${g ? 'Updated' : 'Created'} group "${n.name}"`); save();
      if (!g) setTimeout(() => invite(group(n.id)));
    },
    f => { const r = $('#rm', f); if (r) r.onclick = () => { if (!confirm('Delete this group and all its expenses?')) return; live(g.id).forEach(e => Object.assign(e, { deleted: true, receipt: '', repeat: '', upd: Date.now() })); S.groups = S.groups.filter(x => x !== g); view.gid = null; save(); $('#dlg').close(); render(); }; });
}
function settle({ g, f, t, v }) {
  const upi = S.people[t]?.upi;
  modal('Settle up', `<p>${esc(name(f))} paid ${esc(name(t))}</p><label>Amount (${S.base})<input name="a" type="number" step="0.01" min="0.01" required value="${v / 100}"></label>${f === S.me && upi && S.base === 'INR' ? '<a class="button" id="upi">Pay with UPI app</a><small class="muted">After paying, press Save to record it.</small>' : ''}`,
    form => { const amt = P(form.a.value); if (amt <= 0) return 'Enter an amount.'; S.expenses.push({ id: uid(), gid: g, desc: 'Settlement', orig: amt, cur: S.base, rate: 1, amt, cat: 'Payment', date: today(), type: 'exact', vals: { [t]: amt / 100 }, items: [], opay: { [f]: amt }, payers: { [f]: amt }, shares: { [t]: amt }, repeat: '', note: '', receipt: '', upd: Date.now() }); log(`${name(f)} paid ${name(t)} ${money(amt)}`); save(); },
    form => { const a = $('#upi', form); if (a) { const set = () => a.href = 'upi://pay?' + new URLSearchParams({ pa: upi, pn: S.people[t].name, am: form.a.value, cu: 'INR' }).toString().replace(/\+/g, '%20'); form.a.oninput = set; set(); } });
}

/* ---------- export, share, import ---------- */
function csv(gid) {
  const q = v => '"' + String(v ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""') + '"';
  const ids = Object.keys(S.people);
  const rows = [['Date', 'Group', 'Description', 'Category', `Amount (${S.base})`, 'Original', 'Currency', 'Note', ...ids.map(i => S.people[i].name + ' (net)')]];
  for (const e of live(gid)) rows.push([e.date, group(e.gid)?.name, e.desc, e.cat, e.amt / 100, e.orig / 100, e.cur, e.note, ...ids.map(i => ((e.payers[i] || 0) - (e.shares[i] || 0)) / 100)]);
  download('hisaab.csv', '\ufeff' + rows.map(r => r.map(v => typeof v === 'number' ? v : q(v)).join(',')).join('\n'), 'text/csv');
}
function share(g) {
  const list = S.expenses.filter(e => e.gid === g.id), { sync, ...pub } = g;
  download(`hisaab-${g.name.replace(/[^\p{L}\p{N}]+/gu, '-')}.json`, JSON.stringify({ app: 'hisaab', kind: 'group', base: S.base, group: pub, people: g.members.map(i => S.people[i]), expenses: list }));
  toast('Send this file to your friends');
}
// Imported files are untrusted: ids, dates and images must have safe shapes
function safe(o) {
  if (Array.isArray(o)) return o.every(safe);
  if (o && typeof o === 'object') return Object.entries(o).every(([k, v]) => /^[\w-]+$/.test(k) && k !== '__proto__' && (['id', 'gid', 'me'].includes(k) ? /^[\w-]+$/.test(v) : ['members', 'who', 'aka'].includes(k) ? v.every(x => /^[\w-]+$/.test(x)) : k === 'date' ? /^\d{4}-\d\d-\d\d$/.test(v) : ['cur', 'base'].includes(k) ? CURS.includes(v) : k === 'receipt' ? v === '' || /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v) : ['repeat'].includes(k) ? ['', 'weekly', 'monthly', 'yearly'].includes(v) : ['amt', 'orig', 'rate', 'upd', 't', 'price', 'day'].includes(k) ? Number.isFinite(v) : safe(v)));
  return true;
}
function importGroup(d) {
  if (d.kind !== 'group' || d.app !== 'hisaab' || !safe(d)) return alert('Not a valid shared group file.');
  if (d.base !== S.base) return alert(`This group uses ${d.base}. Your home currency is ${S.base}.`);
  const finish = meId => { mergeGroup(d, meId); log(`Imported group "${d.group.name}"`); recur(); save(); view = { tab: 'groups', gid: d.group.id, q: '' }; };
  const known = d.people.find(p => same(p, S.people[S.me]));
  if (known) { finish(known.id); render(); }
  else modal('Which one is you?', `<label>Your name in this group<select name="w">${opts(d.people.map(p => [p.id, String(p.name)]))}</select></label>`, f => finish(f.w.value));
}
function restore(d) {
  if (d.app !== 'hisaab' || d.kind !== 'backup' || !safe(d.data) || !d.data.people?.[d.data.me]) return alert('Not a valid backup file.');
  if (!confirm('Replace everything on this device with this backup?')) return;
  S = d.data; save(); view = { tab: 'home', gid: null, q: '' }; render();
}

/* ---------- actions ---------- */
function pinForm() {
  modal('PIN lock', `<label>New PIN or passphrase (leave empty to remove)<input name="p" type="password" autocomplete="new-password"></label><label>Repeat<input name="r" type="password" autocomplete="new-password"></label><small class="muted">There is no recovery. If you forget it, your data is gone. Longer is much safer.</small>`,
    async f => { const p = f.p.value; if (p !== f.r.value) return 'They do not match.'; if (p && p.length < 4) return 'Use at least 4 characters.'; if (p) { SALT = crypto.getRandomValues(new Uint8Array(16)); KEY = await derive(p, SALT); } else KEY = SALT = null; await save(); toast(p ? 'PIN set' : 'PIN removed'); });
}
const ACT = {
  add: () => expenseForm(null, view.tab === 'groups' ? view.gid : null),
  exp: d => expenseForm(S.expenses.find(e => e.id === d.id)),
  open: d => { view.gid = d.id; view.q = ''; render(); },
  back: () => { view.gid = null; view.q = ''; render(); },
  newgroup: () => groupForm(),
  editgroup: () => groupForm(group(view.gid)),
  person: d => personForm(d.id),
  settle,
  share: () => share(group(view.gid)),
  copyid: () => navigator.clipboard.writeText(S.people[S.me].user).then(() => toast('ID copied. Send it to your friend')),
  invite: () => invite(group(view.gid)),
  import: () => pickFile(importGroup),
  csv: () => csv(view.tab === 'groups' ? view.gid : null),
  remind: d => window.open('https://wa.me/?text=' + encodeURIComponent(`Hi ${S.people[d.id].name}, friendly reminder: you owe me ${money(friendBal()[d.id])} on our shared expenses.`), '_blank', 'noopener'),
  backup: () => download(`hisaab-backup-${today()}.json`, JSON.stringify({ app: 'hisaab', kind: 'backup', data: S })),
  restore: () => pickFile(restore),
  pin: pinForm,
  lock: () => location.reload(),
  wipe: async () => { if (confirm('Erase all data on this device? This cannot be undone.')) { await idb('readwrite', s => s.clear()); location.reload(); } }
};
document.addEventListener('click', ev => {
  const t = ev.target.closest('[data-tab]'), a = ev.target.closest('[data-a]');
  if (t) { view = { tab: t.dataset.tab, gid: null, q: '' }; render(); scrollTo(0, 0); }
  else if (a) ACT[a.dataset.a]({ ...a.dataset });
});

/* ---------- start / login ---------- */
function start() {
  $('#gate').hidden = true; $('#app').hidden = false;
  if (recur()) save();
  navigator.storage?.persist?.();
  render();
  const p = S.people[S.me];
  if (p.user && !p.user.includes('#')) { p.user = tagged(p.user); save(); render(); }
  if (p.first && p.last && p.user) return syncStart();
  modal('Complete your profile', nameFields(p), f => { const nm = readName(f); if (!nm) return 'Enter first and last name.'; Object.assign(p, nm); p.user ||= tagged(autoUser(p.name)); save(); $('#dlg').oncancel = null; setTimeout(syncStart); });
  $('#dlg [data-x]').hidden = true; $('#dlg').oncancel = e => e.preventDefault();
}
const autoUser = n => (n.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 17) + 'usr').slice(0, 20);
(async () => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
  const rec = await idb('readonly', s => s.get('state'));
  if (rec?.data) { S = rec.data; return start(); }
  const gate = $('#gate'), f = $('form', gate); gate.hidden = false;
  if (rec) { f.innerHTML = '<h1>Hisaab</h1><p>Enter your PIN to unlock</p><input name="p" type="password" required autofocus><p class="err"></p><button class="primary">Unlock</button>'; }
  f.onsubmit = async ev => {
    ev.preventDefault();
    if (rec) {
      try { const key = await derive(f.p.value, rec.salt); S = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv }, key, rec.enc))); KEY = key; SALT = rec.salt; start(); }
      catch { $('.err', f).textContent = 'Wrong PIN.'; }
    } else {
      const nm = readName(f); if (!nm) return;
      const u = clean(f.u.value) || autoUser(nm.name);
      if (badBase(u)) return alert(badBase(u));
      const me = uid();
      S = { me, base: 'INR', people: { [me]: { id: me, ...nm, user: tagged(u), upi: '' } }, groups: [{ id: 'direct', name: 'Non-group', members: [], simplify: false, upd: 0 }], expenses: [], log: [] };
      await save(); start();
    }
  };
})().catch(() => { document.body.innerHTML = '<p style="padding:24px">This browser is blocking local storage. Open the site in a normal (not private) window.</p>'; });
