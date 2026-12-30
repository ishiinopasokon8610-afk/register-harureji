// ==========================================
// sw.js（オフライン対応・プッシュ通知）
// ------------------------------------------
// ・画面(HTML)・同じ場所のJS/CSSは、ネットがあれば最新を取得。無い時だけ保存済みを使う
// ・外部ライブラリ・画像は、保存済みを優先
// ・大きな更新を配る時は CACHE_VERSION を上げる（古いキャッシュが消える）
//
// 【主な変更】
// v155: App Check を追加（reCAPTCHA のファイルは保存しない）
// v135: オフライン対応（ネットが無くてもレジが起動する）
// v136: 同じ場所のファイルは、ネットがある時は必ず最新を取る
// v111: JSファイルを js/ フォルダへ整理
// ==========================================
const CACHE_VERSION = 'v190';
const CACHE_NAME = `register-cache-${CACHE_VERSION}`;

// 最初に必ず保存しておくページ・ファイル
const PRECACHE_PAGES = [
  './',
  './index.html',
  './manifest.json',
  './style.css'
];
// 画面（HTML）の中から探して、一緒に保存するもの
const PRECACHE_HTML_SOURCES = ['./index.html'];

// ブラウザ標準のHTTPキャッシュ（GitHub Pagesは最大10分）を使わず、必ず
// サーバーから最新を取得するためのリクエストを作る（プリキャッシュ用）
function freshRequest(url) {
  return new Request(url, { cache: 'reload' });
}

// アプリの殻（ナビゲーション本体）とみなすリクエストかどうか
function isAppShellRequest(request) {
  if (request.mode === 'navigate') return true;
  const url = new URL(request.url);
  return url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
}

// 同じ場所（オリジン）のファイルか
function isSameOrigin(urlStr) {
  try { return new URL(urlStr, self.location.href).origin === self.location.origin; } catch (e) { return false; }
}

// HTMLの中から、JS・CSS・画像・アイコンのアドレスを集める（外部CDNも含む）
function collectResourceUrls(html, baseUrl) {
  const urls = new Set();
  const add = (u) => {
    if (!u || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('javascript:') || u.startsWith('#')) return;
    try { urls.add(new URL(u, baseUrl).href); } catch (e) { /* 無視 */ }
  };
  for (const m of html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)) add(m[1]);
  for (const m of html.matchAll(/<link[^>]+href=["']([^"']+)["'][^>]*>/gi)) {
    const tag = m[0];
    if (/rel=["'](?:stylesheet|icon|apple-touch-icon|shortcut icon|manifest)/i.test(tag)) add(m[1]);
  }
  for (const m of html.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) add(m[1]);
  return [...urls];
}

// 1つのファイルを保存する。同じ場所のファイルは通常どおり、外部のものは no-cors で取得して保存する
async function precacheOne(cache, url) {
  try {
    if (isSameOrigin(url)) {
      await cache.add(freshRequest(url));
    } else {
      const res = await fetch(new Request(url, { mode: 'no-cors' }));
      await cache.put(url, res);
    }
  } catch (err) {
    console.warn(`[sw] プリキャッシュに失敗しました（このファイルだけスキップ）: ${url}`, err);
  }
}

self.addEventListener('install', (e) => {
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);

      await Promise.all(PRECACHE_PAGES.map((p) => precacheOne(cache, p)));

      const resourceUrls = new Set();
      for (const src of PRECACHE_HTML_SOURCES) {
        try {
          const htmlRes = await fetch(src, { cache: 'no-store' });
          if (!htmlRes.ok) continue;
          const html = await htmlRes.text();
          collectResourceUrls(html, new URL(src, self.location.href).href).forEach((u) => resourceUrls.add(u));
        } catch (err) {
          console.warn(`[sw] ${src} の読み込みに失敗しました:`, err);
        }
      }
      // 少しずつ並列で保存する（一度に大量に取りに行って失敗しないように）
      const list = [...resourceUrls];
      for (let i = 0; i < list.length; i += 12) {
        await Promise.all(list.slice(i, i + 12).map((u) => precacheOne(cache, u)));
      }
    })()
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

// 画面（HTML）を開く要求：ネットが使えれば最新を取り、ネットが無い／遅すぎる時は保存済みの画面を返す
async function handleShellRequest(e, req) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const networkRes = await Promise.race([
      fetch(req, { cache: 'no-cache' }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000))
    ]);
    if (networkRes && networkRes.ok) {
      const clone = networkRes.clone();
      e.waitUntil(cache.put(req, clone));
    }
    return networkRes;
  } catch (err) {
    const cached =
      (await cache.match(req, { ignoreSearch: true })) ||
      (await cache.match('./index.html')) ||
      (await cache.match('./'));
    if (cached) return cached;
    return new Response(
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>オフライン</title>' +
      '<body style="font-family:sans-serif;text-align:center;padding:40px"><h2>📴 オフラインです</h2>' +
      '<p>この端末には、まだ画面のデータが保存されていません。一度、ネットにつないで開いてください。</p></body>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;

  if (req.method !== 'GET') return;

  // App Check が使う reCAPTCHA は、保存せず毎回ブラウザに任せる（古いと確認に失敗するため）
  if (/^https:\/\/www\.(google\.com|gstatic\.com|recaptcha\.net)\/recaptcha\//.test(req.url)) return;

  if (isAppShellRequest(req)) {
    e.respondWith(handleShellRequest(e, req));
    return;
  }

  const sameOrigin = isSameOrigin(req.url);
  // 外部のファイルは、JS・CSS・フォント・画像だけ保存して使う（Firebaseなどの通信にはかかわらない）
  const cacheableExternal = ['script', 'style', 'font', 'image'].includes(req.destination);
  if (!sameOrigin && !cacheableExternal) return;

  // 「キャッシュを使わず取得したい」という指定（アップデート確認など）は、まずネットから取る
  const wantsFresh = req.cache === 'no-store' || req.cache === 'reload';

  e.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);

    if (wantsFresh) {
      try {
        const res = await fetch(req);
        return res;
      } catch (err) {
        const cachedOffline = await cache.match(req, { ignoreSearch: true });
        if (cachedOffline) return cachedOffline;
        throw err;
      }
    }

    // 同じ場所のファイル（JS・CSS・データなど）：ネットがある時は、必ず最新を取りに行く。
    // ネットが無い・遅すぎる（4秒）時だけ、保存済みを使う（古いファイルが残らないようにするため）。
    if (sameOrigin) {
      try {
        const res = await Promise.race([
          fetch(req, { cache: 'no-cache' }),
          // JSは遅くても待つ（古い版で起動すると更新の案内が出るため）。オフラインならすぐ保存済みを使う
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), req.destination === 'script' ? 20000 : 4000))
        ]);
        if (res && res.ok) {
          const clone = res.clone();
          // 同じファイルの古い版（?v= 違い）を消してから保存する
          e.waitUntil(cache.delete(req, { ignoreSearch: true }).then(() => cache.put(req, clone)).catch(() => {}));
        }
        return res;
      } catch (err) {
        const saved = (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true }));
        if (saved) return saved;
        throw err;
      }
    }

    // 外部のファイル（ライブラリ・画像など）：保存済みがあればそれを使う
    const cached = await cache.match(req);
    if (cached) return cached;

    try {
      const res = await fetch(req);
      // 取れたものは次回のために保存する（外部の画像などは opaque でも保存してよい）
      if (res && (res.ok || res.type === 'opaque')) {
        const clone = res.clone();
        e.waitUntil(cache.put(req, clone).catch(() => {}));
      }
      return res;
    } catch (err) {
      const fallback = await cache.match(req, { ignoreSearch: true });
      if (fallback) return fallback;
      throw err;
    }
  })());
});



// ==========================================
// 【プッシュ通知（FCM）の受け取り】（push-notification-system.js / functions/index.js と対）
// ------------------------------------------
// スマホがバックグラウンドでも、Cloud Functions から届いたプッシュを通知として表示する。
// Service Worker は1つのスコープに1つしか置けないため、別ファイル（firebase-messaging-sw.js）
// は作らず、この sw.js に直接 push / notificationclick の処理を足している。
// ・Functions は notification ではなく data（title / body / icon / tag）だけを送る。
//   表示はここで行う。
// ・iPhone(Safari) は「プッシュを受け取ったら必ず通知を表示する」ことが条件なので、
//   タブを開いていても表示を省略しない（省略を繰り返すと購読が取り消されることがある）。
// ==========================================
const PUSH_DEFAULT_ICON = 'https://raw.githubusercontent.com/ishiinopasokon8610-afk/image-list/main/images/register-sabicon.png';

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (err) {
    payload = { data: { title: 'haruレジ', body: event.data ? event.data.text() : '' } };
  }
  const d = payload.data || payload.notification || payload || {};
  const title = d.title || 'haruレジ';
  const options = {
    body: d.body || '',
    icon: d.icon || PUSH_DEFAULT_ICON,
    data: { url: d.url || self.registration.scope }
  };
  // 同じ tag の通知は上書きされる（同じ通知が二重に並ばない）
  if (d.tag) options.tag = d.tag;
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if ('focus' in c) return c.focus();
    }
    return self.clients.openWindow(self.registration.scope);
  })());
});
