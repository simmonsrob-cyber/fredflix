// Fredflix v123 service worker - caches the app shell so it opens offline
const C = 'fredflix-v123';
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
async function ffPlay(r, u) {
  const id = decodeURIComponent(u.pathname.split('/__ffplay/')[1] || '');
  const n = +u.searchParams.get('n') || 0, type = u.searchParams.get('t') || 'video/mp4';
  let CH = 8 << 20;
  if (!id || n < 1) return new Response('bad', { status: 400 });
  const db = await new Promise((res, rej) => { const q = indexedDB.open('fredflix'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const get = i => new Promise((res, rej) => { const q = db.transaction('chunks', 'readonly').objectStore('chunks').get([id, i]); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const tb = v => (v instanceof Blob ? v : new Blob([v]));
  const lastB = await get(n - 1), firstB = await get(0);
  if (!lastB || !firstB) return new Response('missing', { status: 404 });
  const first = tb(firstB), last = tb(lastB);
  if (n > 1) CH = first.size;
  if (!CH || last.size > CH) return new Response('odd chunks', { status: 500 });
  const total = (n - 1) * CH + last.size;
  let a = 0, b = total - 1, partial = false;
  const m = /bytes=(\d*)-(\d*)/.exec(r.headers.get('range') || '');
  if (m) {
    partial = true;
    if (m[1] === '' && m[2] !== '') { a = Math.max(0, total - +m[2]); }
    else { a = m[1] === '' ? 0 : +m[1]; if (m[2] !== '') b = Math.min(total - 1, +m[2]); }
  }
  if (a > b || a >= total) return new Response('range', { status: 416, headers: { 'Content-Range': 'bytes */' + total } });
  let pos = a;
  const stream = new ReadableStream({
    async pull(ctl) {
      if (pos > b) { ctl.close(); return; }
      const ci = Math.floor(pos / CH), off = pos - ci * CH;
      const cv = await get(ci);
      if (!cv) throw new Error('missing chunk ' + ci);
      const blob = tb(cv);
      const end = Math.min(blob.size, off + (b - pos + 1));
      const buf = await blob.slice(off, end).arrayBuffer();
      ctl.enqueue(new Uint8Array(buf));
      pos += end - off;
      if (pos > b) ctl.close();
    }
  });
  const h = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(b - a + 1), 'Cache-Control': 'no-store' };
  if (partial) h['Content-Range'] = 'bytes ' + a + '-' + b + '/' + total;
  return new Response(stream, { status: partial ? 206 : 200, headers: h });
}
self.addEventListener('install', e => {
  e.waitUntil(caches.open(C).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C && k !== IMG && k !== API).map(k => caches.delete(k)))).then(() => self.clients.claim()));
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
