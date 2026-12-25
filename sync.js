'use strict';
/* Live sync: end-to-end encrypted; the server only forwards. Secrets travel in the #link, which is never sent to it. */
const links = new Map(); // secret -> {ws, key, last, online}
const b64 = a => btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const hash = async t => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));

function payload(g) {
  const { sync, ...group } = g;
  return JSON.stringify({ app: 'hisaab', kind: 'group', base: S.base, group, people: g.members.map(i => S.people[i]).filter(Boolean), expenses: S.expenses.filter(e => e.gid === g.id).map(e => ({ ...e, receipt: '' })) });
}
async function send(l, text) {
  if (l.ws?.readyState !== 1) return;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, l.key, new TextEncoder().encode(text)));
  const out = new Uint8Array(12 + enc.length); out.set(iv); out.set(enc, 12);
  l.ws.send(out);
}
async function connect(secret, onData) {
  const l = { last: '', online: 0, closed: false };
  links.set(secret, l);
  l.key = await crypto.subtle.importKey('raw', await hash('key:' + secret), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const room = [...await hash('room:' + secret)].map(x => x.toString(16).padStart(2, '0')).join('');
  const open = l.open = () => {
    if (l.closed) return;
    clearTimeout(l.retry);
    if (l.ws) { l.ws.onclose = l.ws.onmessage = l.ws.onopen = null; l.ws.close(); }
    const ws = l.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/?room=${room}`);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => hello(l, secret);
    ws.onmessage = async ev => {
      if (typeof ev.data === 'string') { l.online = JSON.parse(ev.data).n; return status(); }
      try {
        const u = new Uint8Array(ev.data);
        const m = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, l.key, u.slice(12))));
        onData(l, m, secret);
      } catch (e) { console.warn('Ignored a bad message'); }
    };
    ws.onclose = () => { l.online = 0; status(); l.retry = setTimeout(open, 3000); };
  };
  open();
}
function hello(l, secret) {
  const g = S.groups.find(x => x.sync === secret);
  send(l, g ? '{"hello":1,"state":' + payload(g) + '}' : '{"hello":1}');
}
// phones freeze background tabs: reconnect on return, and re-compare every 10s while open
const reconnect = () => { if (!document.hidden) links.forEach(l => l.open?.()); };
document.addEventListener('visibilitychange', reconnect);
addEventListener('online', reconnect);
addEventListener('pageshow', e => e.persisted && reconnect());
setInterval(() => { if (!document.hidden) links.forEach(hello); }, 10000);
function received(l, m, secret) {
  const g = S.groups.find(x => x.sync === secret);
  if (!g) return;
  const d = m.hello ? m.state : m;
  if (d && d.group?.id === g.id && d.base === S.base && safe(d)) {
    const before = payload(g);
    mergeGroup(d, d.people.find(p => same(p, S.people[S.me]))?.id);
    l.last = payload(g);
    const dropped = !g.members.includes(S.me);
    if (dropped) { g.members.push(S.me); g.upd = Date.now(); }
    if (dropped || l.last !== before) { recur(); save(); render(); }
  }
  if (m.hello) send(l, l.last = payload(g));
}
function push() {
  for (const [secret, l] of links) {
    const g = S.groups.find(x => x.sync === secret);
    if (!g) { if (l.joining) continue; l.closed = true; l.ws?.close(); links.delete(secret); continue; }
    const p = payload(g);
    if (p !== l.last && l.ws?.readyState === 1) send(l, l.last = p);
  }
}
function syncStart() {
  for (const g of S.groups) if (g.sync && !links.has(g.sync)) connect(g.sync, received);
  join();
}
function status() {
  const el = $('#live'), g = view.gid && group(view.gid);
  if (!el || !g?.sync) return;
  const n = links.get(g.sync)?.online || 0;
  el.textContent = n > 1 ? `● Live: ${n} devices connected` : n ? '○ Connected. Waiting for friends to open the app' : '○ Connecting…';
}
async function invite(g) {
  if (!g.sync) { g.sync = b64(crypto.getRandomValues(new Uint8Array(32))); save(); await connect(g.sync, received); render(); }
  const url = `${location.origin}/#join=${g.sync}`;
  const show = () => modal('Invite friends', `<p>Send this link only to group members. Keep Hisaab open while they join.</p><input readonly value="${url}">`, null);
  if (navigator.share) navigator.share({ title: g.name, url }).catch(e => e.name === 'AbortError' || show());
  else navigator.clipboard.writeText(url).then(() => toast('Invite link copied. Send it to your friends')).catch(show);
}
function join() {
  if (!location.hash.startsWith('#join=')) return;
  const secret = location.hash.match(/^#join=([\w-]{43})(\.|$)/)?.[1];
  const done = () => history.replaceState(null, '', location.pathname);
  if (!secret) { done(); return alert('This invite link is incomplete. Ask for a new one.'); }
  const have = S.groups.find(g => g.sync === secret);
  if (have) { done(); view = { tab: 'groups', gid: have.id, q: '' }; return render(); }
  if (links.has(secret)) return;
  modal('Joining group', '<p>Waiting for a group member… ask them to open Hisaab. A sleeping server can take about a minute to wake.</p>');
  connect(secret, (l, m) => {
    if (S.groups.some(g => g.sync === secret)) return received(l, m, secret);
    const d = m.hello ? m.state : m;
    if (!d || !safe(d) || $('#dlg [name=fn]') && $('#dlg').open) return;
    const me = d.people.find(p => p.user === S.people[S.me].user);
    if (d.base !== S.base) { if (S.expenses.length) return alert(`This group uses ${d.base}, but you use ${S.base}.`); S.base = d.base; }
    const mine = S.people[S.me];
    if (d.people.some(p => p.user !== mine.user && String(p.name).toLowerCase() === mine.name.toLowerCase()))
      return modal('Name already taken', `<p>Someone in this group is already called ${esc(mine.name)}. Change yours, for example add a nickname to the last name.</p>${nameFields(mine)}`, f => { const nm = readName(f); if (!nm || nm.name.toLowerCase() === mine.name.toLowerCase()) return 'Enter a different name.'; Object.assign(mine, nm); save(); l.open(); setTimeout(() => modal('Joining group', '<p>Just a moment…</p>')); });
    mergeGroup(d, me?.id);
    const g = group(d.group.id); g.sync = secret;
    if (!g.members.includes(S.me)) { g.members.push(S.me); g.upd = Date.now(); }
    l.joining = false; done(); view = { tab: 'groups', gid: g.id, q: '' };
    log(`Joined group "${g.name}"`); save(); $('#dlg').close(); render();
    toast(`Joined ${g.name}`);
  });
  links.get(secret).joining = true;
}
const keys = p => [p.id, ...(p.aka || [])];
const same = (a, b) => keys(a).some(k => keys(b).includes(k)) || !!a.user?.includes('#') && a.user === b.user;
function mergeGroup(d, meId) {
  const map = {};
  for (const p of d.people) {
    let local = p.id === meId ? S.people[S.me] : Object.values(S.people).find(x => same(x, p));
    if (!local) local = S.people[p.id] = { id: p.id, name: String(p.name), user: String(p.user || ''), upi: String(p.upi || ''), aka: [] };
    local.aka = [...new Set([...(local.aka || []), ...keys(p)])].filter(k => k !== local.id);
    if (p.user && !local.user?.includes('#')) local.user = String(p.user);
    if (p.user && local.name === local.user.split('#')[0]) local.name = String(p.name);
    if ((p.named || 0) > (local.named || 0)) Object.assign(local, { name: String(p.name), first: String(p.first || ''), last: String(p.last || ''), named: p.named });
    if (!local.upi && p.upi) local.upi = String(p.upi);
    map[p.id] = local.id;
  }
  const m = k => map[k] || k, obj = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [m(k), v]));
  const { sync, ...g } = { ...d.group, members: d.group.members.map(m), def: d.group.def ? { ...d.group.def, vals: obj(d.group.def.vals) } : null };
  const old = group(g.id);
  if (!old) S.groups.push(g); else if (g.upd > (old.upd || 0)) Object.assign(old, g);
  for (const raw of d.expenses) {
    const e = { ...raw, payers: obj(raw.payers), opay: obj(raw.opay), shares: obj(raw.shares), vals: obj(raw.vals), items: (raw.items || []).map(t => ({ ...t, who: t.who.map(m) })) };
    const x = S.expenses.find(y => y.id === e.id);
    if (!x) S.expenses.push(e); else if (e.upd > x.upd) Object.assign(x, e, { receipt: e.deleted ? '' : e.receipt || x.receipt });
  }
}
addEventListener('hashchange', () => S && !$('#app').hidden && join());
