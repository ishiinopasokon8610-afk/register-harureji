// ==========================================
// developer-mode-system.js
// ------------------------------------------
// 画面左下のバージョン表記（例: v3.0.84）を、続けて16回タップ（クリック）すると
// 「デベロッパーモード」の画面が開き、今使っている端末の
//   ・端末の種類（機種・OS）
//   ・ブラウザ（名前とバージョン）
//   ・IPアドレス（インターネットに出る時のグローバルIP）
// を表示する。あわせて
//   ・この端末の名前の設定（「レジ用スマホ」など。ブラウザは端末本来の名前を教えてくれないため、自分でつける）
//   ・いまアプリを開いている他の端末の一覧（端末の名前・種類・ブラウザ・ログイン中の担当者）
//   ・通知のテスト（ふつう／緊急の通知を、この端末や他の端末に出してみる。通知の状態も表示）
//   ・効果音のテスト（鳴らしたい音のボタンを押すと、その音が鳴る）
//   ・環境の詳細（ページのアドレス・ネット接続・画面サイズ・CPU/メモリ・バッテリー・保存容量・
//     アプリとして起動しているか・Service Worker など）
//   ・同期の状態（接続中の端末数・送受信の数・通信の遅れ・通信テスト。sync-diagnostic-system.js と同じ情報）
//   ・エラーログ（スマホでF12が使えなくても、出たエラーをその場で確認・コピーできる）
//   ・保存データ（localStorage）の件数・サイズ・大きい項目（見るだけ。消さない）
//   ・ツール（再読み込み、キャッシュを消して再読み込み、全情報のコピー）
// も出す。他の端末の一覧は、firebase-sync-system.js の channel で「いますか？」と呼びかけ、
// 開いている端末が返事をする方式（常時の通信はしない。データ用コードが未設定だと他の端末は調べられない）。
//
// ・タップとタップの間が1.5秒以上あくと、数え直し。
// ・IPアドレスは、開いた時だけ外部サービス（api.ipify.org）に問い合わせて調べる。
//   通信できない時は「取得できませんでした」と表示する。
// ・見た目のCSSは style.css（.dev-mode-〜）に入っている。
// update-notification-system.js が作るバージョン表記を使うため、それより後ろで読み込むこと。
// ==========================================
(function developerModeSystem() {
    'use strict';
    if (window.__developerModeLoaded) return;
    window.__developerModeLoaded = true;

    var NEED_TAPS = 16;
    var MAX_GAP_MS = 1500;
    var BADGE_ID = 'app-version-badge';
    var OVERLAY_ID = 'dev-mode-overlay';

    var taps = 0;
    var lastTapAt = 0;

    /* ---------- バージョン表記をタップできるようにする ---------- */
    function prepareBadge() {
        var b = document.getElementById(BADGE_ID);
        if (!b) return;
        if (!b.classList.contains('dev-mode-hit')) b.classList.add('dev-mode-hit');
        // update-notification-system.js が付けた「pointer-events:none（触れても反応しない）」は
        // HTMLに直接書かれた指定で、CSSファイルでは上書きできないため、ここで直接解除する。
        // （解除しないと、触れた先がバージョン表記ではなく、下にあるホーム画面になってしまう）
        if (b.style.pointerEvents !== 'auto') b.style.pointerEvents = 'auto';
    }
    setInterval(prepareBadge, 1000);
    prepareBadge();

    function onBadge(e) {
        return !!(e.target && e.target.closest && e.target.closest('#' + BADGE_ID));
    }

    // 【ホーム画面の長押し（自動化バーコード一覧など）が反応しないように】
    // バージョン表記はホーム画面の上に重なっているため、連打すると、ホーム画面側の
    // 「長押し」の判定にも触れが届いて、自動バーコード一覧などが開いてしまう。
    // そこで、バージョン表記への触れは、他の処理（ホーム画面など）に渡さず、ここで止める。
    // window の「キャプチャ」段階（いちばん最初）で止めるので、他のファイルの
    // 読み込み順に関係なく先に効く。
    ['pointerdown', 'pointerup', 'pointermove', 'pointercancel', 'mousedown', 'mouseup',
     'touchstart', 'touchend', 'touchmove', 'touchcancel', 'dblclick', 'contextmenu', 'dragstart', 'selectstart'
    ].forEach(function (type) {
        window.addEventListener(type, function (e) {
            if (!onBadge(e)) return;
            e.stopImmediatePropagation();
            if (type === 'contextmenu' || type === 'dblclick' || type === 'dragstart' || type === 'selectstart') e.preventDefault();
        }, true);
    });

    window.addEventListener('click', function (e) {
        if (!onBadge(e)) return;
        e.stopImmediatePropagation();
        var now = Date.now();
        taps = (now - lastTapAt <= MAX_GAP_MS) ? taps + 1 : 1;
        lastTapAt = now;
        if (taps >= NEED_TAPS) {
            taps = 0;
            openDeveloperMode();
        }
    }, true);

    /* ---------- 端末・ブラウザの判定 ---------- */
    function detectDevice(ua, highEntropy) {
        var touch = navigator.maxTouchPoints || 0;
        var model = (highEntropy && highEntropy.model) ? highEntropy.model : '';
        var kind, os = '';

        if (/iPhone/.test(ua)) { kind = 'iPhone'; var m = ua.match(/OS (\d+)[_\d]*/); os = 'iOS' + (m ? ' ' + m[1] : ''); }
        else if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) { kind = 'iPad'; var m2 = ua.match(/OS (\d+)[_\d]*/); os = 'iPadOS' + (m2 ? ' ' + m2[1] : ''); }
        else if (/Android/.test(ua)) {
            kind = /Mobile/.test(ua) ? 'Androidスマートフォン' : 'Androidタブレット';
            var m3 = ua.match(/Android (\d+[\.\d]*)/); os = 'Android' + (m3 ? ' ' + m3[1] : '');
        }
        else if (/Windows/.test(ua)) { kind = 'Windowsパソコン'; var m4 = ua.match(/Windows NT (\d+\.\d+)/); os = 'Windows' + (m4 ? ' (NT ' + m4[1] + ')' : ''); }
        else if (/Macintosh|Mac OS X/.test(ua)) { kind = 'Mac'; os = 'macOS'; }
        else if (/CrOS/.test(ua)) { kind = 'Chromebook'; os = 'ChromeOS'; }
        else if (/Linux/.test(ua)) { kind = 'Linuxパソコン'; os = 'Linux'; }
        else { kind = '不明な端末'; }

        var text = kind;
        if (model) text += '（機種: ' + model + '）';
        if (os) text += ' / ' + os;
        text += ' / 画面 ' + screen.width + '×' + screen.height + (touch > 0 ? ' / タッチ操作あり' : '');
        return text;
    }

    function detectBrowser(ua) {
        var rules = [
            [/EdgA?\/([\d.]+)/, 'Microsoft Edge'],
            [/OPR\/([\d.]+)/, 'Opera'],
            [/SamsungBrowser\/([\d.]+)/, 'Samsung Internet'],
            [/FxiOS\/([\d.]+)/, 'Firefox（iOS）'],
            [/Firefox\/([\d.]+)/, 'Firefox'],
            [/CriOS\/([\d.]+)/, 'Chrome（iOS）'],
            [/Chrome\/([\d.]+)/, 'Chrome'],
            [/Version\/([\d.]+).*Safari/, 'Safari']
        ];
        for (var i = 0; i < rules.length; i++) {
            var m = ua.match(rules[i][0]);
            if (m) return rules[i][1] + ' ' + m[1];
        }
        return '不明なブラウザ';
    }

    function fetchWithTimeout(url, ms) {
        var ctrl = new AbortController();
        var t = setTimeout(function () { ctrl.abort(); }, ms);
        return fetch(url, { signal: ctrl.signal, cache: 'no-store' })
            .then(function (r) { clearTimeout(t); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .catch(function (e) { clearTimeout(t); throw e; });
    }

    function fetchIp() {
        return fetchWithTimeout('https://api.ipify.org?format=json', 6000)
            .catch(function () { return fetchWithTimeout('https://api64.ipify.org?format=json', 6000); })
            .then(function (d) { return d && d.ip ? String(d.ip) : null; })
            .catch(function () { return null; });
    }


    /* ---------- 端末の名前・他の端末の一覧 ---------- */
    var PRESENCE_EVENT = 'dev-presence';
    var subscribedAt = 0;
    var currentPingId = '';
    var foundDevices = {};
    var onDevicesChanged = null;

    // 【重要】端末のIDと名前は、localStorage ではなく、この端末だけの IndexedDB に保存する。
    // localStorage の pos_ で始まる項目は、バックアップ／同期で他の端末にも配られてしまい、
    // すべての端末が同じ名前・同じIDになってしまうため。
    // 名前が他の端末に伝わるのは、一覧を開いた時の「返事」の中だけ（どこにも保存されない）。
    var idCache = '';
    var nameCache = '';
    var tempId = '';
    function newDeviceId() { return 'dev-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
    function idbOpen() {
        return new Promise(function (resolve, reject) {
            var r = indexedDB.open('haru-device-local', 1);
            r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
            r.onsuccess = function () { resolve(r.result); };
            r.onerror = function () { reject(r.error); };
        });
    }
    function idbGet(k) {
        return idbOpen().then(function (db) {
            return new Promise(function (resolve, reject) {
                var q = db.transaction('kv').objectStore('kv').get(k);
                q.onsuccess = function () { resolve(q.result); };
                q.onerror = function () { reject(q.error); };
            });
        });
    }
    function idbSet(k, v) {
        return idbOpen().then(function (db) {
            return new Promise(function (resolve, reject) {
                var tx = db.transaction('kv', 'readwrite');
                tx.objectStore('kv').put(v, k);
                tx.oncomplete = function () { resolve(); };
                tx.onerror = function () { reject(tx.error); };
            });
        });
    }
    try {
        Promise.all([idbGet('id'), idbGet('name')]).then(function (r) {
            idCache = r[0] || newDeviceId();
            if (!r[0]) idbSet('id', idCache).catch(function () { /* 無視 */ });
            nameCache = r[1] || '';
        }).catch(function () { /* IndexedDB が使えない時は、開いている間だけの仮のIDになる */ });
    } catch (e) { /* 無視 */ }

    function getDeviceId() {
        if (idCache) return idCache;
        if (!tempId) tempId = newDeviceId();
        return tempId;
    }
    function getDeviceName() { return nameCache; }
    function setDeviceName(v) {
        nameCache = v || '';
        idbSet('name', nameCache).catch(function () { /* 無視 */ });
    }
    function loginNameNow() {
        try {
            if (typeof isLoggedIn === 'function' && isLoggedIn() && typeof getCurrentSession === 'function') {
                var s = getCurrentSession();
                if (s && s.user && s.user.name) return String(s.user.name);
            }
        } catch (e) { /* 無視 */ }
        return '';
    }
    function myInfo() {
        var ua = navigator.userAgent || '';
        return {
            id: getDeviceId(),
            name: getDeviceName() || '（名前未設定）',
            kind: detectDevice(ua, null).split(' / ')[0],
            browser: detectBrowser(ua),
            login: loginNameNow()
        };
    }
    function channelOrNull() {
        return (typeof channel !== 'undefined' && channel && typeof channel.publish === 'function' && typeof channel.subscribe === 'function') ? channel : null;
    }
    function onPresence(msg) {
        var d = msg && msg.data;
        if (!d || d.from === getDeviceId() || d.id === getDeviceId()) return;
        if (d.type === 'ping') {
            // 開いた直後に再生される古い呼びかけには返事しない
            if (Date.now() - subscribedAt < 4000) return;
            if (Math.abs(Date.now() - (d.at || 0)) > 60000) return;
            var c = channelOrNull();
            if (!c) return;
            var me = myInfo();
            try { c.publish(PRESENCE_EVENT, { type: 'pong', replyTo: d.pingId, id: me.id, name: me.name, kind: me.kind, browser: me.browser, login: me.login }); } catch (e) { /* 無視 */ }
        } else if (d.type === 'pong') {
            if (d.replyTo && d.replyTo === currentPingId) {
                d.seenAt = Date.now();
                foundDevices[d.id] = d;
                if (onDevicesChanged) onDevicesChanged();
            }
        }
    }
    function setupPresence() {
        var c = channelOrNull();
        if (!c) { setTimeout(setupPresence, 1000); return; }
        subscribedAt = Date.now();
        try { c.subscribe(PRESENCE_EVENT, onPresence); } catch (e) { /* 無視 */ }
        // sync-diagnostic-system.js の「通信テスト」の合図も受け取る（同じ合図を使うので、どちらの画面からでも確認できる）
        try {
            c.subscribe('diag-ping', function (m) {
                var d = (m && m.data) || {};
                if (m && m.own) return;
                diagPings.unshift({ at: Date.now(), from: d.label || '?' });
                if (diagPings.length > 6) diagPings.pop();
                if (onSyncChanged) onSyncChanged();
            });
        } catch (e) { /* 無視 */ }
        // 他の端末の「通知のテスト」から届いたテスト通知を、この端末で出す
        try {
            c.subscribe('dev-notify-test', function (m) {
                var d = (m && m.data) || {};
                if ((m && m.own) || d.from === getDeviceId()) return;
                if (Date.now() - subscribedAt < 4000) return;           // 開いた直後に再生される古い合図は無視
                if (Math.abs(Date.now() - (d.at || 0)) > 60000) return; // 古い合図は無視
                fireTestNotice(!!d.urgent, d.name || '');
            });
        } catch (e) { /* 無視 */ }
    }
    var diagPings = [];
    var onSyncChanged = null;
    setupPresence();

    function sendPing(keep) {
        // keep=true は自動の呼びかけ直し（一覧を消さず、ちらつかせない）
        if (!keep) {
            foundDevices = {};
            currentPingId = 'p' + Math.random().toString(36).slice(2, 9);
        }
        var c = channelOrNull();
        if (!c) return false;
        try { c.publish(PRESENCE_EVENT, { type: 'ping', from: getDeviceId(), pingId: currentPingId, at: Date.now() }); } catch (e) { return false; }
        return true;
    }

    function renderDevices(listEl, statusEl, canAsk, waiting) {
        listEl.textContent = '';
        var all = [Object.assign({ self: true }, myInfo())];
        Object.keys(foundDevices).forEach(function (k) { all.push(foundDevices[k]); });
        all.sort(function (a, b) { return (b.login ? 1 : 0) - (a.login ? 1 : 0); });
        all.forEach(function (d) {
            var row = document.createElement('div');
            row.className = 'dev-mode-device' + (d.login ? ' is-login' : '');
            var top = document.createElement('div');
            top.className = 'dev-mode-device-name';
            top.textContent = (d.name || '（名前未設定）') + (d.self ? '（この端末）' : '');
            var state = document.createElement('span');
            state.className = 'dev-mode-device-state';
            state.textContent = d.login ? 'ログイン中: ' + d.login : '未ログイン';
            top.appendChild(state);
            var sub = document.createElement('div');
            sub.className = 'dev-mode-device-sub';
            sub.textContent = (d.kind || '') + ' / ' + (d.browser || '');
            row.appendChild(top); row.appendChild(sub);
            listEl.appendChild(row);
        });
        statusEl.textContent = !canAsk ? '※データ用コードが未設定のため、他の端末は調べられません。'
            : (waiting ? '他の端末の返事を待っています…' : (all.length === 1 ? '他に応答した端末はありません（アプリを開いている端末だけが表示されます）。' : ''));
    }

    /* ---------- 通知のテスト ---------- */
    function fireTestNotice(urgent, from) {
        var title = (urgent ? '🚨 緊急のテスト通知' : '🔔 テスト通知') + (from ? '（' + from + 'から）' : '');
        var body = 'デベロッパーモードからのテスト通知です。' + (urgent ? '緊急用のアイコンで出ています。' : '');
        if (urgent && typeof window.fireUrgentNotification === 'function') window.fireUrgentNotification(title, body);
        else if (typeof window.fireDesktopNotification === 'function') window.fireDesktopNotification(title, body);
    }
    function notifState() {
        var on = false;
        try { on = typeof window.isDesktopNotificationEnabled === 'function' && !!window.isDesktopNotificationEnabled(); } catch (e) { /* 無視 */ }
        var perm = (typeof Notification !== 'undefined') ? Notification.permission : 'unsupported';
        var permText = { granted: '許可済み', denied: '拒否されています（ブラウザの設定から許可が必要）', 'default': 'まだ許可を聞いていません', unsupported: 'この端末・ブラウザは非対応' }[perm] || String(perm);
        var pushOn = false;
        try { pushOn = localStorage.getItem('pos_sync_push_receiver') === 'true'; } catch (e) { /* 無視 */ }
        var pushOk = ('serviceWorker' in navigator) && ('PushManager' in window) && typeof Notification !== 'undefined';
        var pushText = pushOn ? 'ON' : 'OFF';
        if (!pushOk) pushText += '（この端末・ブラウザはスマホ通知に非対応）';
        return { on: on, perm: permText, push: pushText };
    }

    /* ---------- 効果音のテスト ---------- */
    function soundTests() {
        var list = [
            ['クリック', function () { playSound('click'); }, typeof playSound === 'function'],
            ['成功', function () { playSound('success'); }, typeof playSound === 'function'],
            ['エラー', function () { playSound('error'); }, typeof playSound === 'function'],
            ['ビープ', function () { playSound('beep'); }, typeof playSound === 'function'],
            ['会計完了音', function () { playCheckoutCompleteSound(); }, typeof playCheckoutCompleteSound === 'function'],
            ['アップデート通知音', function () { playUpdateNoticeSound(); }, typeof playUpdateNoticeSound === 'function'],
            ['音声（読み上げ）', function () { speak('おんせい の てすと です'); }, typeof speak === 'function']
        ];
        return list;
    }


    /* ---------- エラーログ（console.error / warn・画面のエラー・読み込み失敗） ---------- */
    var logBuf = [];
    var LOG_MAX = 100;
    function fmtArg(a) {
        try {
            if (a instanceof Error) return (a.message || String(a)) + (a.stack ? ' | ' + String(a.stack).split('\n')[1] : '');
            if (typeof a === 'object' && a !== null) { var j = JSON.stringify(a); return j && j.length > 300 ? j.slice(0, 300) + '…' : j; }
            return String(a);
        } catch (e) { return '(表示できない値)'; }
    }
    function pushLog(level, text) {
        var d = new Date();
        var t = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2);
        logBuf.push({ level: level, time: t, text: String(text).slice(0, 600) });
        if (logBuf.length > LOG_MAX) logBuf.shift();
        if (onLogChanged) onLogChanged();
    }
    var onLogChanged = null;
    ['error', 'warn'].forEach(function (lv) {
        var orig = console[lv];
        if (!orig || orig.__devMode) return;
        var wrapped = function () {
            try { pushLog(lv, Array.prototype.map.call(arguments, fmtArg).join(' ')); } catch (e) { /* 無視 */ }
            return orig.apply(this, arguments);
        };
        wrapped.__devMode = true;
        console[lv] = wrapped;
    });
    window.addEventListener('error', function (e) {
        if (e.target && e.target !== window && (e.target.src || e.target.href)) {
            pushLog('error', '読み込み失敗: ' + (e.target.src || e.target.href));
        } else {
            pushLog('error', (e.message || 'エラー') + (e.filename ? ' (' + e.filename.split('/').pop() + ':' + e.lineno + ')' : ''));
        }
    }, true);
    window.addEventListener('unhandledrejection', function (e) {
        pushLog('error', '未処理のPromiseエラー: ' + fmtArg(e.reason));
    });

    /* ---------- 環境の詳細 ---------- */
    function fmtBytes(n) {
        if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
        return Math.round(n / 1024) + ' KB';
    }
    function envRows() {
        var rows = [];
        var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
        rows.push(['ページのアドレス', location.origin === 'null' ? location.href : (location.origin + location.pathname)]);
        if (location.protocol === 'file:') rows.push(['※注意', 'file:// で開いています（ログイン・同期は使えません）']);
        rows.push(['ネット接続', (navigator.onLine ? 'オンライン' : 'オフライン') +
            (conn ? '（' + (conn.effectiveType || '') + (conn.downlink ? ' / 約' + conn.downlink + 'Mbps' : '') + (conn.rtt ? ' / 遅延' + conn.rtt + 'ms' : '') + '）' : '')]);
        rows.push(['画面', screen.width + '×' + screen.height + '（表示領域 ' + window.innerWidth + '×' + window.innerHeight + ' / 倍率 ' + (window.devicePixelRatio || 1) + '）']);
        rows.push(['言語・時間帯', (navigator.language || '') + ' / ' + (function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return '不明'; } })()]);
        rows.push(['CPU・メモリ', (navigator.hardwareConcurrency ? navigator.hardwareConcurrency + 'コア' : 'コア数不明') + ' / ' + (navigator.deviceMemory ? '約' + navigator.deviceMemory + 'GB以上' : 'メモリ不明')]);
        var standalone = false;
        try { standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch (e) { /* 無視 */ }
        rows.push(['起動方法', standalone ? 'アプリとして起動（ホーム画面から）' : 'ブラウザで表示']);
        rows.push(['Service Worker', '調べています…']);
        rows.push(['保存容量', '調べています…']);
        rows.push(['バッテリー', '調べています…']);
        var up = Math.round(performance.now() / 60000);
        rows.push(['開いてからの時間', up + '分']);
        rows.push(['データ同期（channel）', channelOrNull() ? '使える状態' : '未接続（データ用コード未設定など）']);
        var mgr = '不明';
        try { if (typeof isManagerAuthorized === 'function') mgr = isManagerAuthorized() ? '認証済み' : '未認証'; } catch (e) { /* 無視 */ }
        rows.push(['店長認証', mgr]);
        var lg = loginNameNow();
        rows.push(['ログイン中の担当者', lg || '未ログイン']);
        return rows;
    }
    function fillAsyncEnv(cells) {
        try {
            if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
                navigator.serviceWorker.getRegistration().then(function (reg) {
                    cells['Service Worker'].textContent = reg
                        ? '登録済み（' + (navigator.serviceWorker.controller ? '動作中' : 'まだ制御していません') + '）'
                        : '未登録';
                }).catch(function () { cells['Service Worker'].textContent = '調べられませんでした'; });
            } else cells['Service Worker'].textContent = 'この環境では使えません';
        } catch (e) { /* 無視 */ }
        try {
            if (navigator.storage && navigator.storage.estimate) {
                navigator.storage.estimate().then(function (est) {
                    cells['保存容量'].textContent = fmtBytes(est.usage || 0) + ' 使用 / 上限 ' + fmtBytes(est.quota || 0);
                }).catch(function () { cells['保存容量'].textContent = '調べられませんでした'; });
            } else cells['保存容量'].textContent = 'この環境では調べられません';
        } catch (e) { /* 無視 */ }
        try {
            if (navigator.getBattery) {
                navigator.getBattery().then(function (b) {
                    cells['バッテリー'].textContent = Math.round(b.level * 100) + '%（' + (b.charging ? '充電中' : '充電していない') + '）';
                }).catch(function () { cells['バッテリー'].textContent = '調べられませんでした'; });
            } else cells['バッテリー'].textContent = 'この環境では調べられません（iPhone/Safariなど）';
        } catch (e) { /* 無視 */ }
    }

    /* ---------- 保存データ（localStorage）の件数・サイズ ---------- */
    function storageSummary() {
        var items = [], total = 0;
        try {
            for (var k = 0; k < localStorage.length; k++) {
                var key = localStorage.key(k);
                var size = (key.length + (localStorage.getItem(key) || '').length) * 2;
                total += size;
                items.push({ key: key, size: size });
            }
        } catch (e) { /* 無視 */ }
        items.sort(function (a, b) { return b.size - a.size; });
        return { count: items.length, total: total, top: items.slice(0, 12) };
    }

    /* ---------- キャッシュを消して再読み込み（保存データ・設定は消さない） ---------- */
    function clearCachesAndReload() {
        var jobs = [];
        try {
            if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
                jobs.push(navigator.serviceWorker.getRegistrations().then(function (regs) {
                    return Promise.all(regs.map(function (r) { return r.unregister(); }));
                }));
            }
        } catch (e) { /* 無視 */ }
        try {
            if (window.caches && caches.keys) {
                jobs.push(caches.keys().then(function (keys) { return Promise.all(keys.map(function (k) { return caches.delete(k); })); }));
            }
        } catch (e) { /* 無視 */ }
        Promise.all(jobs).catch(function () { /* 無視 */ }).then(function () { location.reload(); });
    }

    var syncTimer = null;
    var liveTimer = null;
    var unwatch = [];   // 開いている間だけの「変化の知らせ」の登録を解除する処理

    function watch(target, type, handler) {
        if (!target || !target.addEventListener) return;
        target.addEventListener(type, handler);
        unwatch.push(function () { target.removeEventListener(type, handler); });
    }

    // 変化があった時に、画面の真ん中に大きく「バッ」と出す
    function popChange(text) {
        var old = document.getElementById('dev-mode-pop');
        if (old) old.remove();
        var p = document.createElement('div');
        p.id = 'dev-mode-pop';
        p.textContent = text;
        p.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2147483000;' +
            'background:#1a237e;color:#fff;font-size:clamp(22px,6vw,36px);font-weight:bold;text-align:center;' +
            'padding:24px 28px;border-radius:18px;box-shadow:0 8px 32px rgba(0,0,0,.45);width:max-content;max-width:86vw;pointer-events:none';
        document.body.appendChild(p);
        setTimeout(function () { p.remove(); }, 1800);
    }

    /* ---------- 画面 ---------- */
    function closeDeveloperMode() {
        onDevicesChanged = null;
        onLogChanged = null;
        onSyncChanged = null;
        if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
        if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
        unwatch.forEach(function (f) { f(); });
        unwatch = [];
        var o = document.getElementById(OVERLAY_ID);
        if (o) o.remove();
    }

    function addRow(table, label, value) {
        var tr = document.createElement('tr');
        var th = document.createElement('th');
        var td = document.createElement('td');
        th.textContent = label;
        td.textContent = value;
        tr.appendChild(th); tr.appendChild(td);
        table.appendChild(tr);
        return td;
    }

    // 開いたり閉じたりできる区画
    function addSection(box, title, open) {
        var d = document.createElement('details');
        d.className = 'dev-mode-details';
        if (open) d.open = true;
        var sm = document.createElement('summary');
        sm.className = 'dev-mode-section-title';
        sm.textContent = title;
        d.appendChild(sm);
        var body = document.createElement('div');
        body.className = 'dev-mode-section-body';
        d.appendChild(body);
        box.appendChild(d);
        return body;
    }

    function makeBtn(text, cls, handler) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'modal-btn ' + cls;
        b.textContent = text;
        b.addEventListener('click', handler);
        return b;
    }

    function copyText(text, btn, label) {
        var done = function () { var o = label; btn.textContent = 'コピーしました'; setTimeout(function () { btn.textContent = o; }, 1500); };
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(done, function () { /* 無視 */ }); return; }
        } catch (e) { /* 無視 */ }
        try {
            var ta = document.createElement('textarea');
            ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
            document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); done();
        } catch (e) { /* 無視 */ }
    }

    function openDeveloperMode() {
        try { if (typeof playSound === 'function') playSound('success'); } catch (e) { /* 無視 */ }
        closeDeveloperMode();

        var overlay = document.createElement('div');
        overlay.id = OVERLAY_ID;
        overlay.className = 'modal-overlay dev-mode-overlay';

        var box = document.createElement('div');
        box.className = 'modal-box slide-up-modal medium dev-mode-box';

        var title = document.createElement('h3');
        title.className = 'modal-title navy';
        title.textContent = '🛠 デベロッパーモード';
        box.appendChild(title);

        /* --- 基本情報（常に表示） --- */
        var table = document.createElement('table');
        table.className = 'dev-mode-table';
        var ua = navigator.userAgent || '';
        var deviceCell = addRow(table, '端末の種類', detectDevice(ua, null));
        addRow(table, 'ブラウザ', detectBrowser(ua));
        var ipCell = addRow(table, 'IPアドレス', '調べています…');
        addRow(table, 'アプリのバージョン', (typeof APP_VERSION !== 'undefined') ? APP_VERSION : '不明');
        box.appendChild(table);

        try {
            if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
                navigator.userAgentData.getHighEntropyValues(['model']).then(function (h) {
                    deviceCell.textContent = detectDevice(ua, h);
                }).catch(function () { /* 無視 */ });
            }
        } catch (e) { /* 無視 */ }
        fetchIp().then(function (ip) {
            ipCell.textContent = ip || '取得できませんでした（通信できない状態かもしれません）';
        });

        /* --- この端末の名前 --- */
        var nameBody = addSection(box, 'この端末の名前', true);
        var nameRow = document.createElement('div');
        nameRow.className = 'dev-mode-name-row';
        var nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.className = 'modal-input dev-mode-name-input';
        nameInput.placeholder = '例: レジ用スマホ、事務所のパソコン';
        nameInput.maxLength = 30;
        nameInput.value = getDeviceName();
        nameInput.setAttribute('autocomplete', 'off');
        var nameSave = makeBtn('保存', 'primary dev-mode-small-btn', function () {});
        nameRow.appendChild(nameInput); nameRow.appendChild(nameSave);
        nameBody.appendChild(nameRow);
        var nameNote = document.createElement('div');
        nameNote.className = 'dev-mode-note';
        nameNote.textContent = '※名前はこの端末の中だけに保存され、Firebaseや他の端末には保存・同期されません（一覧を開いた時に、返事として伝わるだけです）。';
        nameBody.appendChild(nameNote);

        /* --- いま開いているデバイス --- */
        var devBody = addSection(box, 'いま開いているデバイス', true);
        var devList = document.createElement('div');
        devList.className = 'dev-mode-devices';
        devBody.appendChild(devList);
        var devStatus = document.createElement('div');
        devStatus.className = 'dev-mode-note';
        devBody.appendChild(devStatus);
        var reBtn = makeBtn('再検索', 'cancel dev-mode-small-btn', function () { search(); });
        devBody.appendChild(reBtn);

        var canAsk = !!channelOrNull();
        var searchTimer = null;
        function search() {
            canAsk = !!channelOrNull();
            if (canAsk) canAsk = sendPing();
            renderDevices(devList, devStatus, canAsk, canAsk);
            clearTimeout(searchTimer);
            searchTimer = setTimeout(function () { renderDevices(devList, devStatus, canAsk, false); }, 5000);
        }
        onDevicesChanged = function () { renderDevices(devList, devStatus, canAsk, true); };
        nameSave.addEventListener('click', function () {
            setDeviceName(nameInput.value.trim());
            nameSave.textContent = '保存しました';
            setTimeout(function () { nameSave.textContent = '保存'; }, 1500);
            renderDevices(devList, devStatus, canAsk, false);
        });
        search();

        /* --- 環境の詳細 --- */
        var envBody = addSection(box, '環境の詳細', false);
        var envTable = document.createElement('table');
        envTable.className = 'dev-mode-table';
        var envCells = {};
        envRows().forEach(function (r) { envCells[r[0]] = addRow(envTable, r[0], r[1]); });
        envBody.appendChild(envTable);
        fillAsyncEnv(envCells);

        /* --- 同期の状態（通信速度など） --- */
        var syncBody = addSection(box, '同期の状態（通信速度など）', false);
        var syncTable = document.createElement('table');
        syncTable.className = 'dev-mode-table';
        syncBody.appendChild(syncTable);
        function agoText(ms) { var sec = Math.max(0, Math.round((Date.now() - ms) / 1000)); return sec < 60 ? sec + '秒前' : Math.round(sec / 60) + '分前'; }
        function renderSync() {
            syncTable.textContent = '';
            var P = window.PosSync || null;
            if (!P) { addRow(syncTable, '同期', '仕組みが読み込まれていません'); return; }
            var status = '不明', devs = '-', hasCode = false, stats = null;
            try { status = P.getStatus(); } catch (e) { /* 無視 */ }
            try { devs = P.getDeviceCount(); } catch (e) { /* 無視 */ }
            try { hasCode = !!(P.getCode && P.getCode()); } catch (e) { /* 無視 */ }
            try { stats = P.getStats && P.getStats(); } catch (e) { /* 無視 */ }
            addRow(syncTable, '同期の状態', String(status));
            addRow(syncTable, '接続中の端末数', String(devs));
            addRow(syncTable, 'データ用コード', hasCode ? '設定済み' : '⚠ 未設定（同期しません）');
            if (stats) {
                addRow(syncTable, '送信 / 受信', stats.sent + ' 件 / ' + stats.received + ' 件');
                addRow(syncTable, '通信の遅れ（平均）', stats.recentLagAvgMs + ' ms');
            }
            try {
                var seen = JSON.parse(localStorage.getItem('pos_sync_last_seen') || 'null');
                if (seen) { var k = Object.keys(seen)[0]; if (k && seen[k]) addRow(syncTable, '最後に受信', agoText(seen[k].t)); }
            } catch (e) { /* 無視 */ }
            addRow(syncTable, '通信テストの受信', diagPings.length ? diagPings.map(function (p) { return p.from + '（' + agoText(p.at) + '）'; }).join(' / ') : 'まだ届いていません');
        }
        renderSync();
        onSyncChanged = renderSync;
        syncTimer = setInterval(renderSync, 2000);
        var syncBtns = document.createElement('div');
        syncBtns.className = 'dev-mode-btn-row';
        syncBtns.appendChild(makeBtn('📡 通信テスト', 'cancel dev-mode-small-btn', function () {
            try {
                var P = window.PosSync || {};
                var label = (P.DEVICE_TAG ? String(P.DEVICE_TAG).slice(-4) : '') + ' (' + (/Mobi|Android|iPhone/i.test(navigator.userAgent) ? 'スマホ' : 'PC') + ')';
                var c = channelOrNull();
                if (c) c.publish('diag-ping', { label: label, t: Date.now() });
            } catch (e) { console.warn('[dev-mode] 通信テストの送信に失敗:', e); }
        }));
        if (typeof window.openSyncDiag === 'function') {
            syncBtns.appendChild(makeBtn('🔍 詳しい診断画面', 'cancel dev-mode-small-btn', function () { window.openSyncDiag(); }));
        }
        syncBody.appendChild(syncBtns);
        var syncNote = document.createElement('div');
        syncNote.className = 'dev-mode-note';
        syncNote.textContent = '※「通信テスト」を押すと、同じデータ用コードの他の端末に合図を送ります。他の端末のデベロッパーモード（または診断画面）の「通信テストの受信」に届けば、通信できています。';
        syncBody.appendChild(syncNote);

        /* --- エラーログ --- */
        var logBody = addSection(box, 'エラーログ', false);
        var logBox = document.createElement('div');
        logBox.className = 'dev-mode-log';
        logBody.appendChild(logBox);
        function renderLog() {
            logBox.textContent = '';
            if (logBuf.length === 0) {
                var none = document.createElement('div');
                none.className = 'dev-mode-note';
                none.textContent = 'エラーはまだありません（このページを開いてから出たもの）。';
                logBox.appendChild(none);
                return;
            }
            logBuf.slice().reverse().forEach(function (l) {
                var row = document.createElement('div');
                row.className = 'dev-mode-log-row is-' + l.level;
                row.textContent = l.time + ' ' + (l.level === 'warn' ? '⚠ ' : '✖ ') + l.text;
                logBox.appendChild(row);
            });
        }
        onLogChanged = renderLog;
        renderLog();
        var logBtns = document.createElement('div');
        logBtns.className = 'dev-mode-btn-row';
        var logCopy = makeBtn('ログをコピー', 'cancel dev-mode-small-btn', function () {
            copyText(logBuf.map(function (l) { return l.time + ' [' + l.level + '] ' + l.text; }).join('\n'), logCopy, 'ログをコピー');
        });
        logBtns.appendChild(logCopy);
        logBtns.appendChild(makeBtn('ログを消す', 'cancel dev-mode-small-btn', function () { logBuf = []; renderLog(); }));
        logBody.appendChild(logBtns);

        /* --- 保存データ --- */
        var stBody = addSection(box, '保存データ（localStorage）', false);
        var stTable = document.createElement('table');
        stTable.className = 'dev-mode-table';
        function renderStorage() {
            var st = storageSummary();
            stTable.textContent = '';
            addRow(stTable, '項目の数', st.count + ' 件');
            addRow(stTable, '合計サイズ（概算）', fmtBytes(st.total) + '（上限の目安は約5MB）');
            st.top.forEach(function (it, n) { addRow(stTable, (n === 0 ? '大きい順: ' : '') + it.key, fmtBytes(it.size)); });
        }
        renderStorage();
        stBody.appendChild(stTable);
        var stNote = document.createElement('div');
        stNote.className = 'dev-mode-note';
        stNote.textContent = '※見るだけです。ここからデータを消したり書き換えたりはしません。';
        stBody.appendChild(stNote);

        /* --- 通知のテスト --- */
        var ntBody = addSection(box, '通知のテスト（スマホ・パソコン）', false);
        var ntTable = document.createElement('table');
        ntTable.className = 'dev-mode-table';
        ntBody.appendChild(ntTable);
        function renderNotifState() {
            ntTable.textContent = '';
            var s = notifState();
            addRow(ntTable, '通知（この端末）', s.on ? 'ON' : 'OFF（OFFのときは何も出ません。ホームの通知ボタンでONにしてください）');
            addRow(ntTable, 'OSの通知の許可', s.perm);
            addRow(ntTable, 'スマホ通知（プッシュ）', s.push);
        }
        renderNotifState();
        var ntGrid = document.createElement('div');
        ntGrid.className = 'dev-mode-sound-grid';
        var ntStatus = document.createElement('div');
        ntStatus.className = 'dev-mode-note';
        function afterNotifTest() { setTimeout(renderNotifState, 500); }
        function delayedTest(btn, urgent) {
            var label = btn.textContent;
            btn.disabled = true;
            btn.textContent = '5秒後に出します…';
            setTimeout(function () {
                fireTestNotice(urgent, '');
                btn.disabled = false;
                btn.textContent = label;
                afterNotifTest();
            }, 5000);
        }
        function sendToOthers(urgent) {
            var c = channelOrNull();
            if (!c) { ntStatus.textContent = '※データ用コードが未設定のため、他の端末には送れません。'; return; }
            try {
                c.publish('dev-notify-test', { from: getDeviceId(), name: myInfo().name, urgent: !!urgent, at: Date.now() });
                ntStatus.textContent = '他の端末に送りました（アプリを開いている端末にだけ届きます）。';
            } catch (e) { ntStatus.textContent = '送れませんでした。'; console.warn('[dev-mode] テスト通知の送信に失敗:', e); }
        }
        var ntButtons = [
            ['🔔 ふつうの通知を出す', function () { fireTestNotice(false, ''); afterNotifTest(); }],
            ['🚨 緊急の通知を出す', function () { fireTestNotice(true, ''); afterNotifTest(); }],
            ['⏱ 5秒後にふつうの通知', function (b) { delayedTest(b, false); }],
            ['⏱ 5秒後に緊急の通知', function (b) { delayedTest(b, true); }],
            ['📲 他の端末にふつうの通知を送る', function () { sendToOthers(false); }],
            ['📲 他の端末に緊急の通知を送る', function () { sendToOthers(true); }]
        ];
        ntButtons.forEach(function (nb) {
            var b = makeBtn(nb[0], 'cancel dev-mode-sound-btn', function () {
                try { nb[1](b); } catch (e) { console.warn('[dev-mode] 通知のテストに失敗:', e); }
            });
            ntGrid.appendChild(b);
        });
        ntBody.appendChild(ntGrid);
        ntBody.appendChild(ntStatus);
        var ntNote = document.createElement('div');
        ntNote.className = 'dev-mode-note';
        ntNote.textContent = '※画面を見ている間は、画面の上にお知らせが出ます（緊急は、パソコンでは同時にOSの通知も出ます）。画面を見ていない間のOS通知を試すときは、「5秒後に出す」を押してから、別のタブやアプリに切り替えてください（スマホの画面ロック中は、5秒後の通知が出ないことがあります）。スマホ通知がONの端末は、画面を見ていない間はプッシュ通知の担当なので、ここではOS通知は出ません。「他の端末に送る」は、アプリを開いている他の端末に、通知を出させるテストです。アプリを閉じている端末に届くスマホ通知（プッシュ）そのものの送信テストは、まだありません。';
        ntBody.appendChild(ntNote);

        /* --- 効果音のテスト --- */
        var sndBody = addSection(box, '効果音のテスト', false);
        var sndGrid = document.createElement('div');
        sndGrid.className = 'dev-mode-sound-grid';
        soundTests().forEach(function (t) {
            var b = makeBtn('▶ ' + t[0], 'cancel dev-mode-sound-btn', function () {
                try { t[1](); } catch (e) { console.warn('[dev-mode] 効果音のテストに失敗:', e); }
            });
            if (!t[2]) { b.disabled = true; b.title = 'この画面では使えません'; }
            sndGrid.appendChild(b);
        });
        sndBody.appendChild(sndGrid);
        var sndNote = document.createElement('div');
        sndNote.className = 'dev-mode-note';
        sndNote.textContent = '※音は端末の音量に従います。';
        sndBody.appendChild(sndNote);

        /* --- ツール --- */
        var toolBody = addSection(box, 'ツール', false);
        var toolGrid = document.createElement('div');
        toolGrid.className = 'dev-mode-sound-grid';
        toolGrid.appendChild(makeBtn('🔄 再読み込み', 'cancel dev-mode-sound-btn', function () { location.reload(); }));
        var armed = false, armTimer = null;
        var clrBtn = makeBtn('🧹 キャッシュを消して再読み込み', 'cancel dev-mode-sound-btn', function () {
            if (!armed) {
                armed = true;
                clrBtn.textContent = 'もう一度押すと実行します';
                clearTimeout(armTimer);
                armTimer = setTimeout(function () { armed = false; clrBtn.textContent = '🧹 キャッシュを消して再読み込み'; }, 4000);
                return;
            }
            clearCachesAndReload();
        });
        toolGrid.appendChild(clrBtn);
        toolBody.appendChild(toolGrid);
        var toolNote = document.createElement('div');
        toolNote.className = 'dev-mode-note';
        toolNote.textContent = '※キャッシュ（古いファイルの控え）とService Workerだけを消します。商品・履歴・設定などの保存データは消えません。「古い画面のまま直らない」時に使います。';
        toolBody.appendChild(toolNote);

        /* --- 下のボタン --- */
        var group = document.createElement('div');
        group.className = 'modal-btn-group';
        var copyBtn = makeBtn('全情報をコピー', 'primary', function () {
            var parts = [];
            Array.prototype.forEach.call(table.querySelectorAll('tr'), function (tr) { parts.push(tr.children[0].textContent + ': ' + tr.children[1].textContent); });
            parts.push('--- 環境 ---');
            Array.prototype.forEach.call(envTable.querySelectorAll('tr'), function (tr) { parts.push(tr.children[0].textContent + ': ' + tr.children[1].textContent); });
            parts.push('--- 他のデバイス ---');
            Object.keys(foundDevices).forEach(function (k) { var d = foundDevices[k]; parts.push((d.name || '名前未設定') + ' / ' + d.kind + ' / ' + d.browser + ' / ' + (d.login ? 'ログイン中:' + d.login : '未ログイン')); });
            parts.push('--- エラーログ ---');
            logBuf.forEach(function (l) { parts.push(l.time + ' [' + l.level + '] ' + l.text); });
            copyText(parts.join('\n'), copyBtn, '全情報をコピー');
        });
        var closeBtn = makeBtn('閉じる', 'cancel', closeDeveloperMode);
        group.appendChild(copyBtn);
        group.appendChild(closeBtn);
        box.appendChild(group);

        overlay.appendChild(box);
        // 枠の外をタップしても閉じない（連打の続きで、うっかり閉じてしまわないように）。閉じるのは「閉じる」ボタンだけ。
        document.body.appendChild(overlay);
        overlay.style.display = 'flex';

        /* --- 変化した瞬間に書き換える --- */
        function refreshEnv() {
            envRows().forEach(function (r) {
                if (r[1] !== '調べています…' && envCells[r[0]]) envCells[r[0]].textContent = r[1];
            });
        }
        function onNetwork(text) {
            refreshEnv();
            if (text) popChange(text);
            fetchIp().then(function (ip) { ipCell.textContent = ip || '取得できませんでした（通信できない状態かもしれません）'; });
        }
        watch(window, 'online', function () { onNetwork('📶 ネットにつながりました'); });
        watch(window, 'offline', function () { onNetwork('📵 オフラインになりました'); });
        watch(navigator.connection, 'change', function () { onNetwork(''); });
        watch(window, 'resize', refreshEnv);
        if (navigator.getBattery) {
            navigator.getBattery().then(function (b) {
                if (!overlay.isConnected) return;   // 調べている間に閉じられた
                function show() { fillAsyncEnv(envCells); }
                watch(b, 'chargingchange', function () {
                    show();
                    popChange(b.charging ? '🔌 充電を始めました' : '🔋 充電器が抜かれました');
                });
                watch(b, 'levelchange', show);
            }).catch(function () { /* 無視 */ });
        }

        /* --- 開いている間は、中身を自動で書き換える（知らせが来ない項目の分） --- */
        var tick = 0;
        liveTimer = setInterval(function () {
            tick++;
            // 環境の詳細（「調べています…」の項目は fillAsyncEnv が入れ直す）
            refreshEnv();
            fillAsyncEnv(envCells);
            renderStorage();
            // 他の端末：5秒ごとに呼びかけ直し、12秒返事がない端末は一覧から外す
            if (tick % 5 === 0 && channelOrNull()) { canAsk = true; sendPing(true); }
            Object.keys(foundDevices).forEach(function (k) {
                if (Date.now() - foundDevices[k].seenAt > 12000) delete foundDevices[k];
            });
            if (tick > 5) renderDevices(devList, devStatus, canAsk, false);
            // IPアドレスは外部サービスに聞くので、30秒ごと
            if (tick % 30 === 0) fetchIp().then(function (ip) { if (ip) ipCell.textContent = ip; });
        }, 1000);
    }

    window.openDeveloperMode = openDeveloperMode;
})();
