// Fredflix v133 service worker - caches the app shell so it opens offline
const C = 'fredflix-v133';
const ASSETS = ['./index.html'];
const IMG = 'ffx-img', API = 'ffx-api';
const LIM = { 'ffx-img': 1500, 'ffx-api': 400 };
async function trim(n) { try { const c = await caches.open(n); const ks = await c.keys(); for (let i = 0; i < ks.length - LIM[n]; i++) await c.delete(ks[i]); } catch (e) {} }
async function netFirst(r) {
  const c = await caches.open(API);
  try { const res = await fetch(r); if (res.ok) { c.put(r, res.clone()); trim(API); } return res; }
  catch (err) { const hit = await c.match(r, { ignoreVary: true }); if (hit) return hit; throw err; }
}
async function imgFirst(r) {
  const c = await caches.open(IMG);
  const hit = await c.match(r.url, { ignoreVary: true });
  if (hit) return hit;
  try {
    let res; try { res = await fetch(r.url, { mode: 'cors' }); } catch (e) { res = await fetch(r); }
    if (res && (res.ok || res.type === 'opaque')) { c.put(r.url, res.clone()); trim(IMG); }
    return res;
  } catch (err) { return Response.error(); }
}
const OFFC = {};
async function ffOffsets(db, id, n, tag) {
  const k = id + '|' + n + '|' + tag;
  if (OFFC[k]) return OFFC[k];
  const ck = new Request(location.origin + '/__off/' + encodeURIComponent(k));
  try {
    const oc = await caches.open('ffx-off'); const hit = await oc.match(ck);
    if (hit) {
      const o = await hit.json();
      if (o && o.length === n + 1) {
        const g0 = await new Promise((res, rej) => { const q = db.transaction('chunks', 'readonly').objectStore('chunks').get([id, 0]); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
        const g1 = await new Promise((res, rej) => { const q = db.transaction('chunks', 'readonly').objectStore('chunks').get([id, n - 1]); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
        const sz = v => (v ? (v.size !== undefined ? v.size : v.byteLength) : -1);
        if (sz(g0) === o[1] - o[0] && sz(g1) === o[n] - o[n - 1]) { OFFC[k] = o; return o; }
      }
    }
  } catch (e) {}
  const sizes = await new Promise((res, rej) => {
    const out = [];
    const q = db.transaction('chunks', 'readonly').objectStore('chunks').openCursor(IDBKeyRange.bound([id, 0], [id, n - 1]));
    q.onsuccess = () => { const c = q.result; if (!c) { res(out); return; } const v = c.value; out[c.key[1]] = (v && (v.size !== undefined ? v.size : v.byteLength)) || 0; c.continue(); };
    q.onerror = () => rej(q.error);
  });
  const offs = [0];
  for (let i = 0; i < n; i++) { if (!sizes[i]) return null; offs.push(offs[i] + sizes[i]); }
  for (const x in OFFC) if (x.indexOf(id + '|') === 0) delete OFFC[x];
  OFFC[k] = offs;
  try { const oc = await caches.open('ffx-off'); await oc.put(ck, new Response(JSON.stringify(offs))); } catch (e) {}
  return offs;
}
async function ffPlay(r, u) {
  const id = decodeURIComponent(u.pathname.split('/__ffplay/')[1] || '');
  const n = +u.searchParams.get('n') || 0, type = u.searchParams.get('t') || 'video/mp4';
  if (!id || n < 1) return new Response('bad', { status: 400 });
  const db = await new Promise((res, rej) => { const q = indexedDB.open('fredflix'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const get = i => new Promise((res, rej) => { const q = db.transaction('chunks', 'readonly').objectStore('chunks').get([id, i]); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const tb = v => (v instanceof Blob ? v : new Blob([v]));
  const offs = await ffOffsets(db, id, n, u.searchParams.get('s') || '');
  if (!offs) return new Response('missing chunks', { status: 404 });
  const total = offs[n];
  const find = p => { let lo = 0, hi = n - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (offs[mid] <= p) lo = mid; else hi = mid - 1; } return lo; };
  let a = 0, b = total - 1, partial = false;
  const m = /bytes=(\d*)-(\d*)/.exec(r.headers.get('range') || '');
  if (m) {
    partial = true;
    if (m[1] === '' && m[2] !== '') { a = Math.max(0, total - +m[2]); }
    else { a = m[1] === '' ? 0 : +m[1]; if (m[2] !== '') b = Math.min(total - 1, +m[2]); }
  }
  if (a > b || a >= total) return new Response('range', { status: 416, headers: { 'Content-Range': 'bytes */' + total } });
  if (partial && b - a + 1 > 32 * 1024 * 1024) b = a + 32 * 1024 * 1024 - 1;
  const parts = [];
  let pos = a;
  while (pos <= b) {
    const ci = find(pos), off = pos - offs[ci];
    const cv = await get(ci);
    if (!cv) return new Response('missing chunk ' + ci, { status: 404 });
    const blob = tb(cv);
    const end = Math.min(blob.size, off + (b - pos + 1));
    parts.push(blob.slice(off, end));
    pos += end - off;
  }
  const body = new Blob(parts, { type });
  const h = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(body.size), 'Cache-Control': 'no-store' };
  if (partial) h['Content-Range'] = 'bytes ' + a + '-' + b + '/' + total;
  return new Response(body, { status: partial ? 206 : 200, headers: h });
}
self.addEventListener('install', e => {
  e.waitUntil(caches.open(C).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C && k !== IMG && k !== API && k !== 'ffx-off').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin === location.origin && u.pathname.indexOf('/__ffplay/') >= 0) { e.respondWith(ffPlay(r, u).catch(() => new Response('err', { status: 500 }))); return; }
  if (u.origin !== location.origin) {
    if (u.hostname === 'api.themoviedb.org') { e.respondWith(netFirst(r)); return; }
    if (r.destination === 'image') { e.respondWith(imgFirst(r)); return; }
    return;
  }
  const key = r.mode === 'navigate' ? './index.html' : r;
  e.respondWith(caches.match(key, { ignoreSearch: true }).then(hit => {
    const net = fetch(key, { cache: 'no-cache' }).then(res => {
      if (res.ok) { const cp = res.clone(); caches.open(C).then(c => c.put(key, cp)); }
      return res;
    }).catch(() => hit);
    return hit || net;
  }));
});
