// ==========================================
// notification-dismiss-history-system.js
// ------------------------------------------
// 【この機能】（通知まわりの使いやすさ改善）
//  ① 画面の上に出る通知に「×」ボタンを付ける。
//  ② 通知は、右にも左にもスワイプ（指やマウスで横になぞる）して消せる。
//     少しだけなぞって離したときは、元の位置にもどる。
//  ③ 通知は同時に1件だけ表示する（新しい通知が来たら、前の通知は消えて置き換わる）。
//     パソコン／スマホのOS通知（画面を見ていない間の通知）も、同じ印（タグ）を付けて
//     「前の通知と置き換わる」ようにする。
//  ④ 過去の通知は、ホーム →「データ管理・ロゴ設定」画面の「🔔 通知の履歴」から見られる
//     （新しい順・最大100件・「全て消す」付き）。
//     履歴はこの端末の IndexedDB（haru-device-local）にだけ保存する。
//     localStorage（pos_ で始まる項目）に置くと、バックアップ／同期で他の端末に配られてしまうため。
//  ⑤ デベロッパーモード（バージョン表記を16回タップ）の「通知のテスト」に、
//     パソコン用の項目を追加する。
//       ・「パソコンでは、ふつうの通知もOS通知で出す」のON/OFF（初期値はOFF＝これまで通り）
//       ・「OS通知をテスト」ボタン（画面を見ている間でも、パソコン本体の通知を出す）
//
// 【実装方針】（他の追加機能ファイルと同じ「フック方式」）
//  ・notifications-system.js / mobile-notification-fix-system.js / developer-mode-system.js は編集しない。
//  ・fireDesktopNotification を後からラップして、「通知が出た」記録だけを取る。
//  ・画面上の通知（.haru-notif-toast）は、DOMの変化を見て、×ボタンやスワイプを後から付ける。
//  ・データ管理画面とデベロッパーモードの画面にも、DOMの変化を見て、あとから部品を差し込む。
//
// 【導入方法】
// index_min.html で、mobile-notification-fix-system.js より「後ろ」に読み込んでください。
//   <script src="js/mobile-notification-fix-system.js"></script>
//   <script src="js/notification-dismiss-history-system.js"></script>
// ==========================================
(function notificationDismissHistory() {
    'use strict';
    if (window.__notifDismissHistoryLoaded) return;
    window.__notifDismissHistoryLoaded = true;

    var HISTORY_KEY = 'notifHistory';      // IndexedDB: 通知の履歴
    var PC_OS_KEY = 'pcOsNormal';          // IndexedDB: パソコンではふつうの通知もOS通知で出す
    var MAX_HISTORY = 100;                 // 履歴に残す件数
    var OS_TAG = 'haru-pos-notification';  // OS通知を「1件だけ」にするための印
    var SWIPE_MIN_PX = 60;                 // これ以上なぞったら消す
    var pcOsNormal = false;

    /* ---------- この端末だけの保存場所（IndexedDB） ----------
       mobile-notification-fix-system.js と同じ入れ物（haru-device-local の kv）を使う */
    function idbOpen() {
        return new Promise(function (resolve, reject) {
            var r = indexedDB.open('haru-device-local', 1);
            r.onupgradeneeded = function () { if (!r.result.objectStoreNames.contains('kv')) r.result.createObjectStore('kv'); };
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

    function isMobileDevice() {
        var ua = navigator.userAgent || '';
        return /Android|iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
    }

    /* ---------- 見た目（CSS） ---------- */
    function injectStyle() {
        if (document.getElementById('haru-nh-style')) return;
        var s = document.createElement('style');
        s.id = 'haru-nh-style';
        s.textContent = [
            '.haru-notif-toast{touch-action:pan-y;pointer-events:auto;-webkit-user-select:none;user-select:none;}',
            '.haru-nh-close{flex:0 0 auto;align-self:flex-start;margin-left:auto;width:28px;height:28px;border:none;border-radius:50%;',
            '  background:rgba(128,128,128,.28);color:inherit;font-size:17px;line-height:28px;padding:0;cursor:pointer;font-family:inherit;}',
            '.haru-nh-close:hover{background:rgba(128,128,128,.45);}',
            // データ管理画面の「通知の履歴」ブロック（他のブロックは hs-〇〇 クラスで色が付いているため、ここでも色を付ける）
            '#haru-nh-block{background:#ede7f6;border:2px solid #b39ddb;padding:15px;border-radius:6px;margin-bottom:15px;}',
            '#haru-nh-block .migration-title{color:#4527a0;}',
            '#haru-nh-block .btn-migration{background:#5e35b1;color:#fff;padding:8px 12px;}',
            '.haru-nh-overlay{position:fixed;inset:0;z-index:100002;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:12px;box-sizing:border-box;}',
            '.haru-nh-box{background:#fff;color:#263238;width:min(560px,100%);max-height:88vh;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.4);display:flex;flex-direction:column;padding:16px;box-sizing:border-box;}',
            '.haru-nh-title{margin:0 0 6px;font-size:18px;color:#1a237e;}',
            '.haru-nh-note{font-size:12px;color:#607d8b;margin-bottom:10px;line-height:1.5;}',
            '.haru-nh-list{overflow-y:auto;flex:1 1 auto;min-height:80px;border:1px solid #eceff1;border-radius:8px;}',
            '.haru-nh-item{padding:8px 10px;border-bottom:1px solid #eceff1;border-left:4px solid #90a4ae;}',
            '.haru-nh-item:last-child{border-bottom:none;}',
            '.haru-nh-item.is-urgent{border-left-color:#e53935;background:#fff5f5;}',
            '.haru-nh-time{font-size:11px;color:#78909c;}',
            '.haru-nh-item-title{font-size:14px;font-weight:bold;margin-top:1px;word-break:break-word;}',
            '.haru-nh-item-body{font-size:13px;color:#455a64;margin-top:2px;word-break:break-word;}',
            '.haru-nh-empty{padding:24px 10px;text-align:center;color:#90a4ae;font-size:13px;}',
            '.haru-nh-btns{display:flex;gap:8px;margin-top:12px;}',
            '.haru-nh-btn{flex:1;padding:10px;border:none;border-radius:8px;font-size:14px;font-weight:bold;cursor:pointer;background:#eceff1;color:#37474f;}',
            '.haru-nh-btn.primary{background:#1976d2;color:#fff;}',
            '.haru-nh-btn.warn{background:#ffebee;color:#c62828;}'
        ].join('\n');
        (document.head || document.documentElement).appendChild(s);
    }

    /* =========================================================
       ④ 通知の履歴（この端末だけ・IndexedDB）
       ========================================================= */
    var histPromise = idbGet(HISTORY_KEY)
        .then(function (v) { return Array.isArray(v) ? v : []; })
        .catch(function () { return []; });
    var historyListeners = [];

    function notifyHistoryChanged(list) {
        historyListeners.forEach(function (fn) { try { fn(list); } catch (e) { /* 無視 */ } });
    }
    function addHistory(title, body, urgent) {
        var entry = { t: Date.now(), title: String(title || ''), body: String(body || ''), urgent: !!urgent };
        histPromise = histPromise.then(function (list) {
            list.unshift(entry);
            if (list.length > MAX_HISTORY) list.length = MAX_HISTORY;
            idbSet(HISTORY_KEY, list).catch(function () { /* 保存できなくても、通知自体は止めない */ });
            notifyHistoryChanged(list);
            return list;
        });
    }
    function clearHistory() {
        histPromise = Promise.resolve([]);
        idbSet(HISTORY_KEY, []).catch(function () { /* 無視 */ });
        notifyHistoryChanged([]);
    }

    function fmtTime(t) {
        var d = new Date(t);
        function z(n) { return (n < 10 ? '0' : '') + n; }
        return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()) + ':' + z(d.getSeconds());
    }
    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined) e.textContent = text;
        return e;
    }

    function closeHistory() {
        var o = document.getElementById('haru-nh-overlay');
        if (o) o.remove();
        var i = historyListeners.indexOf(renderHistoryList);
        if (i >= 0) historyListeners.splice(i, 1);
    }
    var historyListEl = null;
    function renderHistoryList(list) {
        if (!historyListEl) return;
        historyListEl.textContent = '';
        if (!list.length) {
            historyListEl.appendChild(el('div', 'haru-nh-empty', 'まだ通知の履歴はありません。'));
            return;
        }
        list.forEach(function (n) {
            var row = el('div', 'haru-nh-item' + (n.urgent ? ' is-urgent' : ''));
            row.appendChild(el('div', 'haru-nh-time', fmtTime(n.t) + (n.urgent ? '　🚨 緊急' : '')));
            row.appendChild(el('div', 'haru-nh-item-title', n.title));
            if (n.body) row.appendChild(el('div', 'haru-nh-item-body', n.body));
            historyListEl.appendChild(row);
        });
    }
    function openHistory() {
        injectStyle();
        closeHistory();
        var ov = el('div', 'haru-nh-overlay');
        ov.id = 'haru-nh-overlay';
        ov.addEventListener('click', function (e) { if (e.target === ov) closeHistory(); });

        var box = el('div', 'haru-nh-box');
        box.appendChild(el('h3', 'haru-nh-title', '🔔 通知の履歴'));
        box.appendChild(el('div', 'haru-nh-note', '新しい順に、最大' + MAX_HISTORY + '件まで残ります。この端末で受け取った通知だけが入ります（他の端末とは同期しません）。'));
        historyListEl = el('div', 'haru-nh-list');
        box.appendChild(historyListEl);

        var btns = el('div', 'haru-nh-btns');
        var clr = el('button', 'haru-nh-btn warn', '全て消す');
        clr.type = 'button';
        var armed = false, armTimer = null;
        clr.addEventListener('click', function () {
            if (!armed) {
                armed = true;
                clr.textContent = 'もう一度押すと全て消えます';
                clearTimeout(armTimer);
                armTimer = setTimeout(function () { armed = false; clr.textContent = '全て消す'; }, 4000);
                return;
            }
            clearTimeout(armTimer);
            armed = false;
            clr.textContent = '全て消す';
            clearHistory();
        });
        var cls = el('button', 'haru-nh-btn primary', '閉じる');
        cls.type = 'button';
        cls.addEventListener('click', closeHistory);
        btns.appendChild(clr);
        btns.appendChild(cls);
        box.appendChild(btns);

        ov.appendChild(box);
        document.body.appendChild(ov);

        historyListeners.push(renderHistoryList);
        histPromise.then(renderHistoryList);
    }

    // 「データ管理・ロゴ設定」画面に、履歴を開くブロックを差し込む
    function refreshCount() {
        var c = document.getElementById('haru-nh-count');
        if (!c) return;
        histPromise.then(function (list) { c.textContent = list.length + '件'; });
    }
    historyListeners.push(refreshCount);

    function ensureHistoryBlock() {
        var screen = document.getElementById('migration-screen');
        if (!screen || document.getElementById('haru-nh-block')) return;
        var block = el('div', 'migration-block');
        block.id = 'haru-nh-block';
        block.appendChild(el('h3', 'migration-title', '🔔 通知の履歴'));
        var desc = el('p', 'migration-desc');
        desc.appendChild(document.createTextNode('これまでに受け取った通知を、新しい順に確認できます（この端末の分だけ・最大' + MAX_HISTORY + '件）。現在：'));
        var count = el('b', '', '…');
        count.id = 'haru-nh-count';
        desc.appendChild(count);
        block.appendChild(desc);
        var open = el('button', 'btn-migration', '📜 過去の通知を見る');
        open.type = 'button';
        open.addEventListener('click', openHistory);
        block.appendChild(open);

        // 「初期化（削除）」のブロックより前に置く（無ければ一番下）
        var danger = screen.querySelector('.migration-block.danger');
        if (danger && danger.parentNode === screen) screen.insertBefore(block, danger);
        else screen.appendChild(block);
        refreshCount();
    }

    /* =========================================================
       fireDesktopNotification をラップして、履歴の記録（と、パソコンのOS通知）を行う
       ========================================================= */
    function osPermissionNow() {
        return (typeof Notification !== 'undefined') ? Notification.permission : 'unsupported';
    }

    // OS通知を出す（同じ印(tag)で出すので、前のOS通知は置き換わる）
    function showOs(title, body, iconUrl) {
        if (osPermissionNow() !== 'granted') return false;
        var icon = iconUrl || (window.HARU_NOTIFICATION_ICONS && window.HARU_NOTIFICATION_ICONS.normal) || undefined;
        var options = { body: body || '', icon: icon, badge: icon, tag: OS_TAG, renotify: true };
        try {
            if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
                navigator.serviceWorker.getRegistration().then(function (reg) {
                    if (reg && reg.showNotification) return reg.showNotification(title, options);
                    var n = new Notification(title, options);
                    n.onclick = function () { window.focus(); n.close(); };
                }).catch(function () { /* 出せない端末は何もしない */ });
                return true;
            }
        } catch (e) { /* 次へ */ }
        try {
            var n2 = new Notification(title, options);
            n2.onclick = function () { window.focus(); n2.close(); };
            return true;
        } catch (e2) { return false; }
    }

    function hookFire() {
        var cur = window.fireDesktopNotification;
        if (typeof cur !== 'function' || cur.__haruNH) return;
        var wrapped = function (title, body, iconUrl, opts) {
            var on = true;
            try { if (typeof window.isDesktopNotificationEnabled === 'function') on = !!window.isDesktopNotificationEnabled(); } catch (e) { /* 無視 */ }
            var urgent = !!(opts && (opts.urgent === true || opts.level === 'urgent'));
            var result = cur.apply(this, arguments);
            if (on) {
                try { addHistory(title, body, urgent); } catch (e) { /* 無視 */ }
                // パソコンで、画面を見ている間のふつうの通知も、OS通知で出す（デベロッパーモードでON）
                // ※緊急は元の処理がすでにOS通知を出す。画面を見ていない間も、元の処理が出す。
                try {
                    if (pcOsNormal && !urgent && !isMobileDevice() && document.visibilityState === 'visible') showOs(title, body, iconUrl);
                } catch (e) { /* 無視 */ }
            }
            return result;
        };
        wrapped.__haruNH = true;
        window.fireDesktopNotification = wrapped;
    }

    // OS通知は、いつも同じ印(tag)を付けて、1件だけが残るようにする（印が無い通知にだけ付ける）
    (function patchShowNotification() {
        try {
            var proto = window.ServiceWorkerRegistration && window.ServiceWorkerRegistration.prototype;
            if (!proto || typeof proto.showNotification !== 'function' || proto.showNotification.__haruNH) return;
            var orig = proto.showNotification;
            var patched = function (title, options) {
                var opts = options || {};
                if (!opts.tag) {
                    try { opts = Object.assign({}, opts, { tag: OS_TAG, renotify: true }); } catch (e) { /* そのまま */ }
                }
                return orig.call(this, title, opts);
            };
            patched.__haruNH = true;
            proto.showNotification = patched;
        } catch (e) { /* 無視 */ }
    })();

    /* =========================================================
       ①②③ 画面上の通知：×ボタン・スワイプ・1件だけ表示
       ========================================================= */
    function dismissToast(t, dir) {
        if (t.__haruNHGone) return;
        t.__haruNHGone = true;
        t.style.transition = 'transform .18s ease, opacity .18s ease';
        t.style.transform = dir ? 'translateX(' + (dir * Math.max(window.innerWidth || 0, 320)) + 'px)' : 'translateY(-8px)';
        t.style.opacity = '0';
        setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 200);
    }

    function enhanceToast(t) {
        if (t.__haruNH) return;
        t.__haruNH = true;

        // 中身を横並びにして、×ボタンを右上に置く（すでに横並びなら何も変えない）
        try {
            if (window.getComputedStyle(t).display !== 'flex') { t.style.display = 'flex'; t.style.alignItems = 'center'; }
        } catch (e) { /* 無視 */ }

        var close = document.createElement('button');
        close.type = 'button';
        close.className = 'haru-nh-close';
        close.setAttribute('aria-label', '閉じる');
        close.textContent = '×';
        close.addEventListener('click', function (e) { e.stopPropagation(); dismissToast(t, 0); });
        t.appendChild(close);

        // 左右スワイプ
        var startX = 0, dx = 0, dragging = false, moved = false, pid = null, suppressClick = false;
        t.addEventListener('pointerdown', function (e) {
            if (e.target && e.target.closest && e.target.closest('.haru-nh-close')) return;
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            startX = e.clientX; dx = 0; dragging = true; moved = false; pid = e.pointerId;
            t.style.transition = 'none';
        });
        t.addEventListener('pointermove', function (e) {
            if (!dragging || e.pointerId !== pid) return;
            dx = e.clientX - startX;
            if (!moved && Math.abs(dx) > 8) {
                moved = true;
                try { t.setPointerCapture(pid); } catch (err) { /* 無視 */ }
            }
            if (moved) {
                t.style.transform = 'translateX(' + dx + 'px)';
                t.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / (t.offsetWidth || 300)));
            }
        });
        function endDrag(e) {
            if (!dragging || (e && e.pointerId !== pid)) return;
            dragging = false;
            if (!moved) return;
            suppressClick = true;                       // なぞった後に「タップ扱い」で閉じてしまうのを防ぐ
            setTimeout(function () { suppressClick = false; }, 300);
            var limit = Math.max(SWIPE_MIN_PX, (t.offsetWidth || 300) * 0.3);
            if (Math.abs(dx) >= limit) {
                dismissToast(t, dx > 0 ? 1 : -1);
            } else {                                    // 元の位置にもどす
                t.style.transition = 'transform .15s ease, opacity .15s ease';
                t.style.transform = '';
                t.style.opacity = '';
            }
        }
        t.addEventListener('pointerup', endDrag);
        t.addEventListener('pointercancel', endDrag);
        t.addEventListener('click', function (e) {
            if (suppressClick) { e.stopImmediatePropagation(); e.preventDefault(); }
        }, true);
    }

    // 通知は同時に1件だけ：新しいものを残して、前のものは消す
    function processToasts(wrap) {
        var toasts = Array.prototype.filter.call(wrap.children, function (c) {
            return c.classList && c.classList.contains('haru-notif-toast');
        });
        if (!toasts.length) return;
        var newest = toasts[toasts.length - 1];
        toasts.forEach(function (t) { if (t !== newest) t.remove(); });
        enhanceToast(newest);
    }

    var toastObserver = null, observedWrap = null;
    function watchToastWrap() {
        var wrap = document.getElementById('haru-notif-toast-wrap');
        if (!wrap || wrap === observedWrap) return;
        observedWrap = wrap;
        if (toastObserver) toastObserver.disconnect();
        toastObserver = new MutationObserver(function () { processToasts(wrap); });
        toastObserver.observe(wrap, { childList: true });
        processToasts(wrap);
    }

    /* =========================================================
       ⑤ デベロッパーモード：パソコンのOS通知
       ========================================================= */
    idbGet(PC_OS_KEY).then(function (v) { pcOsNormal = (v === true); }).catch(function () { /* 無視 */ });

    function ensurePermission() {
        if (typeof Notification === 'undefined') return Promise.resolve('unsupported');
        if (Notification.permission === 'default') {
            return Promise.resolve(Notification.requestPermission()).catch(function () { return Notification.permission; });
        }
        return Promise.resolve(Notification.permission);
    }
    function permMessage(perm) {
        if (perm === 'denied') return 'OSの通知が拒否されています。ブラウザの設定（アドレスバーの左の鍵マークなど）から、このサイトの通知を許可してください。';
        if (perm === 'unsupported') return 'このブラウザは、OSの通知に対応していません。';
        if (perm === 'default') return '通知の許可が決まっていません。もう一度押して、許可してください。';
        return '';
    }

    function enhanceDevPanel(ov) {
        var target = null;
        Array.prototype.forEach.call(ov.querySelectorAll('details'), function (d) {
            var sm = d.querySelector('summary');
            if (sm && sm.textContent.indexOf('通知のテスト') === 0) target = d.querySelector('.dev-mode-section-body');
        });
        if (!target) return;
        ov.__haruNH = true;

        var wrap = el('div', 'haru-nh-dev');
        wrap.appendChild(el('div', 'dev-mode-note', '💻 パソコンのOS通知（画面の右下や通知センターに出る、パソコン本体の通知）'));

        var status = el('div', 'dev-mode-note');
        var pcOnly = isMobileDevice();

        var toggle = el('button', 'modal-btn cancel dev-mode-sound-btn');
        toggle.type = 'button';
        function renderToggle() {
            toggle.textContent = '💻 ふつうの通知もOS通知で出す: ' + (pcOsNormal ? 'ON（タップでOFF）' : 'OFF（タップでON）') + (pcOnly ? '（パソコン専用）' : '');
        }
        renderToggle();
        if (pcOnly) { toggle.disabled = true; toggle.title = 'この設定はパソコン専用です'; }
        toggle.addEventListener('click', function () {
            if (pcOsNormal) {
                pcOsNormal = false;
                idbSet(PC_OS_KEY, false).catch(function () { /* 無視 */ });
                status.textContent = 'OFFにしました。ふつうの通知は、これまで通り画面の上のお知らせだけで出ます。';
                renderToggle();
                return;
            }
            ensurePermission().then(function (perm) {
                pcOsNormal = true;
                idbSet(PC_OS_KEY, true).catch(function () { /* 無視 */ });
                renderToggle();
                status.textContent = perm === 'granted'
                    ? 'ONにしました。画面を見ている間も、ふつうの通知がパソコンのOS通知で出ます（画面上のお知らせも同時に出ます）。'
                    : 'ONにしましたが、OS通知はまだ出せません。' + permMessage(perm);
            });
        });

        var test = el('button', 'modal-btn cancel dev-mode-sound-btn', '💻 OS通知をテスト');
        test.type = 'button';
        test.addEventListener('click', function () {
            ensurePermission().then(function (perm) {
                if (perm !== 'granted') { status.textContent = permMessage(perm); return; }
                var ok = showOs('💻 パソコン通知のテスト', 'これはOS（パソコン本体）の通知です。この通知が見えていれば大丈夫です。');
                status.textContent = ok
                    ? 'OS通知を送りました。出ない場合は、パソコン本体の集中モード（おやすみモード）や、ブラウザの通知設定を確認してください。'
                    : 'OS通知を出せませんでした。';
            });
        });

        var grid = el('div', 'dev-mode-sound-grid');
        grid.appendChild(toggle);
        grid.appendChild(test);
        wrap.appendChild(grid);
        wrap.appendChild(status);

        var note = el('div', 'dev-mode-note', '※この設定はこの端末の中だけに保存され、他の端末とは同期しません。OS通知は、いつも1件だけが表示され、新しい通知が前の通知と置き換わります。');
        wrap.appendChild(note);

        var firstGrid = target.querySelector('.dev-mode-sound-grid');
        if (firstGrid) target.insertBefore(wrap, firstGrid);
        else target.appendChild(wrap);
    }

    /* =========================================================
       起動と見張り
       ========================================================= */
    function onBodyChanged() {
        watchToastWrap();
        var ov = document.getElementById('dev-mode-overlay');
        if (ov && !ov.__haruNH) enhanceDevPanel(ov);
    }

    function start() {
        injectStyle();
        hookFire();
        ensureHistoryBlock();
        onBodyChanged();
        try {
            new MutationObserver(onBodyChanged).observe(document.body, { childList: true });
        } catch (e) { /* 無視 */ }
        // 他のファイルが fireDesktopNotification を後から入れ替えても、ラップし直す／画面の差し込みを補う
        setInterval(function () { hookFire(); ensureHistoryBlock(); watchToastWrap(); }, 1000);
    }

    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start);

    // 動作確認用（コンソールから）: haruNotificationHistory() で履歴を見られる
    window.haruNotificationHistory = function () { return histPromise; };
})();
