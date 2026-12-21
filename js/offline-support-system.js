// ==========================================
// offline-support-system.js
// ------------------------------------------
// ネットが無い（オフライン）状態でも、レジを使い続けられるようにする。
//
// ① 画面の上に「📴 オフライン中」のお知らせを出す（レジは使えること・あとで自動バックアップすることを伝える）。
// ② オフラインでは使えない機能（Google Driveの連携・バックアップ・復元、AI分析など）のボタンを、
//    押せない状態（グレー表示）にする。ネットが戻ると、自動で押せるようにもどる。
//    ※自分で押せなくしたいボタンには、HTMLに data-online-only を付けるだけで対象にできる。
// ③ オフラインの間にデータが変わった場合は、ネットが戻った時に、自動でバックアップする
//    （Firebase側のクラウドバックアップと、Google Driveのバックアップを、同時に実行する）。
//    ・アプリを閉じていて、あとから開き直した時も、バックアップが未実行なら実行する。
//    ・タイムカードの同期も、このタイミングで送り直す。
//    ・お会計履歴・商品・会員なども、他の端末へ全部送り直し、他の端末の分も受け取り直す
//      （オフライン中の会計が、復帰後に他の端末の履歴へ出てくるように）。
//
// ※画面そのもの（HTML・JS・CSS）をオフラインで開けるようにする部分は、sw.js（Service Worker）が担当。
// index_min.html の一番最後で読み込むこと。
// ==========================================
(function offlineSupport() {
    'use strict';
    if (window.__offlineSupportLoaded) return;
    window.__offlineSupportLoaded = true;

    var BANNER_ID = 'haru-offline-banner';
    var dirty = false;          // オフライン中にデータが変わった（まだバックアップしていない）
    var dirtyLoaded = false;
    var backupRunning = false;
    var bannerHideTimer = null;

    /* ---------- この端末だけの保存場所（IndexedDB）に「未バックアップ」の印を残す ---------- */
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
    function setDirty(v) {
        dirty = v;
        idbSet('offlineDirty', v).catch(function () { /* 無視 */ });
    }

    // オフライン中に pos_ の保存データが書き換わったら、「未バックアップ」の印を付ける
    (function watchWrites() {
        try {
            var proto = Storage.prototype;
            if (proto.setItem.__offlineWatch) return;
            var orig = proto.setItem;
            proto.setItem = function (k) {
                if (!navigator.onLine && this === window.localStorage && typeof k === 'string' && k.indexOf('pos_') === 0 && !dirty) {
                    dirty = true;
                    idbSet('offlineDirty', true).catch(function () { /* 無視 */ });
                }
                return orig.apply(this, arguments);
            };
            proto.setItem.__offlineWatch = true;
        } catch (e) { /* 無視 */ }
    })();

    /* ---------- 画面の上のお知らせ ---------- */
    function showBanner(text, kind, autoHideMs) {
        var b = document.getElementById(BANNER_ID);
        if (!b) {
            b = document.createElement('div');
            b.id = BANNER_ID;
            b.className = 'haru-offline-banner';
            document.body.appendChild(b);
        }
        b.textContent = text;
        b.className = 'haru-offline-banner is-' + kind;
        b.style.display = 'block';
        clearTimeout(bannerHideTimer);
        if (autoHideMs) bannerHideTimer = setTimeout(hideBanner, autoHideMs);
    }
    function hideBanner() {
        var b = document.getElementById(BANNER_ID);
        if (b) b.style.display = 'none';
    }

    /* ---------- オフラインでは使えないボタンを押せなくする ---------- */
    var ONLINE_ONLY_ONCLICK = /connectGoogleDrive|backupToGoogleDriveNow|restoreFromGoogleDrive|disconnectGoogleDrive|AiStore|openAiAnalysis|runAiAnalysis|askAi/i;
    var ONLINE_ONLY_TEXT = /Google ?ドライブ|Google ?Drive|Driveに|Driveから|AI分析|AIに(質問|聞)|クラウド(に|から)/;

    function isOnlineOnlyElement(el) {
        if (el.hasAttribute('data-online-only')) return true;
        var oc = el.getAttribute('onclick') || '';
        if (oc && ONLINE_ONLY_ONCLICK.test(oc)) return true;
        if (el.tagName === 'BUTTON') {
            var tx = (el.textContent || '').trim();
            if (tx.length <= 40 && ONLINE_ONLY_TEXT.test(tx)) return true;
        }
        return false;
    }
    function applyOnlineOnly() {
        var offline = !navigator.onLine;
        var nodes = document.querySelectorAll('button, input[type="button"], [data-online-only], [onclick]');
        for (var i = 0; i < nodes.length; i++) {
            var el = nodes[i];
            if (el.id === BANNER_ID) continue;
            var marked = el.getAttribute('data-offline-disabled') === '1';
            if (offline) {
                if (!marked && isOnlineOnlyElement(el)) {
                    el.setAttribute('data-offline-disabled', '1');
                    el.setAttribute('data-offline-was-disabled', el.disabled ? '1' : '0');
                    el.setAttribute('data-offline-title', el.getAttribute('title') || '');
                    if ('disabled' in el) el.disabled = true;
                    el.setAttribute('aria-disabled', 'true');
                    el.classList.add('haru-online-only-disabled');
                    el.setAttribute('title', 'オフラインでは使えません（ネットにつながると使えます）');
                }
            } else if (marked) {
                el.removeAttribute('data-offline-disabled');
                if ('disabled' in el) el.disabled = (el.getAttribute('data-offline-was-disabled') === '1');
                el.removeAttribute('aria-disabled');
                el.classList.remove('haru-online-only-disabled');
                var t = el.getAttribute('data-offline-title');
                if (t) el.setAttribute('title', t); else el.removeAttribute('title');
                el.removeAttribute('data-offline-was-disabled');
                el.removeAttribute('data-offline-title');
            }
        }
    }
    var applyTimer = null;
    function applySoon() { clearTimeout(applyTimer); applyTimer = setTimeout(applyOnlineOnly, 250); }
    function startObserver() {
        try {
            new MutationObserver(function () { if (!navigator.onLine) applySoon(); })
                .observe(document.body, { childList: true, subtree: true });
        } catch (e) { /* 無視 */ }
    }

    /* ---------- ネットが戻った時の自動バックアップ（Firebase と Google Drive を同時に） ---------- */
    function callIf(name) {
        try {
            var fn = window[name];
            if (typeof fn === 'function') return Promise.resolve(fn());
        } catch (e) { return Promise.reject(e); }
        return Promise.resolve(null);
    }
    function runBackupAll() {
        if (backupRunning || !navigator.onLine) return Promise.resolve();
        backupRunning = true;
        showBanner('☁ ネットにつながりました。データをバックアップしています…', 'sync');

        // バックアップ用のFirebase匿名サインインを先に張り直す（オフライン中に切れていることがあるため）
        var pre = callIf('ensureAnonymousAuthForBackup').catch(function () { /* 無視 */ });
        return pre.then(function () {
            // Firebase（クラウドバックアップ）と Google Drive（バックアップ）を、同時に実行する
            return Promise.allSettled([
                callIf('haruPosBackupNow'),
                callIf('writeCloudBackupIfAvailable'),
                callIf('haruTimecardSyncNow'),
                // オフライン中の会計・変更を、他の端末へ送り直す（Firebaseの送信待ちは、アプリを閉じると消えるため）
                // sync-system.js の broadcastAllSyncNow：商品・お会計履歴・タイムカード・会員・自動化バーコードを全部送る
                callIf('broadcastAllSyncNow'),
                // 逆に、オフライン中に他の端末で変わった分も受け取る
                callIf('requestFullSync')
            ]);
        }).then(function (results) {
            var failed = results.filter(function (r) { return r.status === 'rejected'; }).length;
            if (failed === 0) {
                setDirty(false);
                showBanner('✅ バックアップが完了しました。', 'ok', 4000);
            } else {
                showBanner('⚠ 一部のバックアップに失敗しました（あとで自動でやり直します）。', 'warn', 6000);
            }
        }).catch(function () {
            showBanner('⚠ バックアップに失敗しました（あとで自動でやり直します）。', 'warn', 6000);
        }).then(function () { backupRunning = false; });
    }

    function onOffline() {
        showBanner('📴 オフライン中：レジは使えます。ネットにつながると、データは自動でバックアップします。', 'off');
        applyOnlineOnly();
    }
    function onOnline() {
        applyOnlineOnly();
        // つながった直後は不安定なことがあるので、少し待ってから実行する
        setTimeout(function () {
            if (dirty) runBackupAll();
            else { hideBanner(); }
        }, 3000);
    }

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);

    function start() {
        startObserver();
        idbGet('offlineDirty').then(function (v) {
            dirtyLoaded = true;
            if (v === true) dirty = true;
            // 前回オフラインのまま閉じた場合：ネットがあれば、開いてすぐバックアップする
            if (navigator.onLine && dirty) setTimeout(runBackupAll, 6000);
        }).catch(function () { dirtyLoaded = true; });

        if (!navigator.onLine) onOffline(); else applyOnlineOnly();
        // バックアップの失敗が残っている場合の再試行（5分ごと）
        setInterval(function () { if (navigator.onLine && dirty && dirtyLoaded && !backupRunning) runBackupAll(); }, 5 * 60 * 1000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

    window.haruRunBackupAllNow = runBackupAll;
})();

(function(){
'use strict';
function $(id){return document.getElementById(id);}
function sound(n){if(typeof playSound==='function')playSound(n);}
function msg(t){if(typeof showCustomConfirm==='function')showCustomConfirm(t,t,function(){},true);else alert(t);}

/* オフラインではタッチパネルを開けない */
var wasOpen=false;
setInterval(function(){
  var o=$('touch-panel-overlay');
  var open=!!o&&getComputedStyle(o).display!=='none';
  if(open&&!wasOpen&&!navigator.onLine){
    if(typeof window.closeTouchPanel==='function'){try{window.closeTouchPanel();}catch(e){}}
    if(o.isConnected)o.style.display='none';
    if(document.fullscreenElement)document.exitFullscreen().catch(function(){});
    sound('error');msg('オフラインではタッチパネルを開けません。ネットにつないでください。');
    open=false;
  }
  wasOpen=open;
  document.documentElement.classList.toggle('hf-tp',open);
},150);

})();
