/* 離線查看用：把頁面和需要的程式存在裝置上。
   請和 index.html 放在同一個資料夾。資料本身由 Firestore 自己存，不經過這裡。 */
const CACHE = 'p-planner-v1';
const SCOPE = self.registration.scope;
const PAGE = SCOPE;

const ESSENTIAL = [
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-compat.js'
];
const EXTRA = ['https://cdn.jsdelivr.net/npm/chart.js'];

// 只處理這些網址；登入和資料庫的連線一律不碰
const FIXED = ['https://www.gstatic.com/firebasejs/', 'https://fonts.gstatic.com/']; // 內容不會變：先用存好的
const FRESHEN = ['https://cdn.jsdelivr.net/npm/', 'https://fonts.googleapis.com/', 'https://lh3.googleusercontent.com/']; // 先用存好的，背景更新
const startsWithAny = (url, list) => list.some(p => url.startsWith(p));
const cacheable = url => startsWithAny(url, FIXED) || startsWithAny(url, FRESHEN);

function isPage(url) {
  const clean = url.split(/[?#]/)[0];
  return clean === SCOPE || clean === SCOPE + 'index.html';
}

async function savePage(response) {
  if (!response.ok) return;
  // 有些主機會轉址，重新包裝後才能拿來開頁面
  const copy = new Response(await response.blob(), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  await (await caches.open(CACHE)).put(PAGE, copy);
}

async function fetchAndSave(request) {
  const response = await fetch(request);
  if (response.ok || response.type === 'opaque') await (await caches.open(CACHE)).put(request.url || request, response.clone());
  return response;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    await savePage(await fetch(PAGE, { cache: 'no-cache' }));
    await Promise.all(ESSENTIAL.map(url => fetchAndSave(url)));
    await Promise.allSettled(EXTRA.map(url => fetchAndSave(url)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const oldShell = keys.filter(key => key.startsWith('handzhang-shell-')); // 舊版 sw.js 留下的
    const outdated = keys.filter(key => key.startsWith('p-planner-') && key !== CACHE);
    await Promise.all([...oldShell, ...outdated].map(key => caches.delete(key)));
    await self.clients.claim();
    // 從舊版換過來時，畫面上還是舊頁面，自動重新整理一次
    if (oldShell.length) {
      for (const client of await self.clients.matchAll({ type: 'window' })) if (isPage(client.url)) client.navigate(client.url).catch(() => {});
    }
  })());
});

// 第一次打開時，頁面會把已經載入的字型等檔案告訴這裡，一起存起來
self.addEventListener('message', event => {
  if (!event.data || event.data.type !== 'save') return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.allSettled(event.data.urls.filter(cacheable).map(async url => {
      if (!(await cache.match(url))) await fetchAndSave(new Request(url, { mode: 'no-cors' }));
    }));
  })());
});

async function openPage(request) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(PAGE);
  const fresh = fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' });
  if (!saved) return fresh;
  // 有網路就用最新版；4 秒連不上才用存好的
  const slow = new Promise(resolve => setTimeout(() => resolve(null), 4000));
  const response = await Promise.race([fresh.catch(() => null), slow]);
  if (!response || !response.ok) return saved;
  await savePage(response.clone());
  return response.redirected ? cache.match(PAGE) : response;
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') {
    if (isPage(request.url)) event.respondWith(openPage(request));
    return;
  }
  if (!cacheable(request.url)) return;
  event.respondWith((async () => {
    const saved = await (await caches.open(CACHE)).match(request.url);
    if (saved && startsWithAny(request.url, FIXED)) return saved;
    const update = fetchAndSave(request);
    if (!saved) return update;
    event.waitUntil(update.catch(() => {}));
    return saved;
  })());
});
