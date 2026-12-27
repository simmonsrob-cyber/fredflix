// Fredflix v114 service worker - caches the app shell so it opens offline
const C = 'fredflix-v114';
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
