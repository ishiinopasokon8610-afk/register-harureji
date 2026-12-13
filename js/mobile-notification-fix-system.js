// ==========================================
// mobile-notification-fix-system.js
// ------------------------------------------
// 【直す不具合】スマホで通知が来ない。
//
// 【原因】
//  ① notifications-system.js は、通知を new Notification() で出している。
//     スマホ（Android Chrome・iPhoneのSafari）では、この書き方が使えず、通知が出ない。
//  ② 通知の「ON/OFF」を localStorage（pos_notif_enabled）に保存しているため、
//     バックアップ／同期で他の端末の設定と混ざることがある（パソコンがONだとスマホもONの扱いになる、など）。
//
// 【直し方】（notifications-system.js は編集せず、後から読み込んで上書きするフック方式）
//  ・通知は、アプリを「開いている（画面が見えている）間」は、画面の上にお知らせを出す
//    （音とバイブレーション付き）。スマホで一番確実に届く形。
//  ・画面が見えていない間（別のタブ・ロック画面など、アプリは生きている状態）は、
//    Service Worker経由のOS通知で出す（使えない端末では出さない）。
//  ・通知のON/OFFは、この端末の中だけの IndexedDB に保存する（他の端末と混ざらない）。
//  ・OS通知が許可されない／使えない端末でも、ONにすれば、開いている間は画面上のお知らせが出る。
//
// 【v2：通知ボタンをひとつにまとめた】
//  ・ホーム画面の「通知」ボタンと、push-notification-system.js が作る「スマホ通知」ボタンを、
//    「🔔 通知」のひとつにまとめた（スマホ通知のボタンは隠す）。
//  ・スマホ／タブレットでONにすると、画面上のお知らせと、スマホ通知（プッシュ）の両方がONになる。
//    OFFにすると両方OFF。
//  ・パソコンでは、画面上のお知らせ／OS通知だけがON（パソコンを「受け取り専用」にはしない。
//    受け取り専用にすると、パソコンがスマホへ通知を送れなくなるため）。
//  ・スマホ通知がONの端末は、画面を見ていない間はプッシュ通知が届くので、ここからはOS通知を出さない
//    （同じ通知が2回出るのを防ぐ）。
//
// 通知が届くきっかけ（他の端末での追加・お会計・タイムカード・保留放置など）は、これまで通り。
// index_min.html の notifications-system.js より後ろで読み込むこと。
// ==========================================
(function mobileNotificationFix() {
    'use strict';
    if (window.__mobileNotifFixLoaded) return;
    window.__mobileNotifFixLoaded = true;

    // 通知のアイコンと通知音（register-harureji リポジトリの filefolder/ フォルダに置いたもの）
    //   ふつうの通知のアイコン … register-icon
    //   緊急（とっても）の通知のアイコン … NotifyIconGeneratedAumid_14814948363342896378
    //     （同期・バックアップの失敗、店員呼び出し、店長認証の失敗が続いたとき）
    //   通知音 … Windows Notify System Generic.wav（ファイル名は半角スペース入り）
    var FILE_BASE = 'https://ishiinopasokon8610-afk.github.io/register-harureji/filefolder/';
    var NORMAL_ICON = FILE_BASE + 'register-icon.png';
    var URGENT_ICON = FILE_BASE + 'NotifyIconGeneratedAumid_14814948363342896378.png';
    var NOTIFY_SOUND_URL = FILE_BASE + encodeURIComponent('Windows Notify System Generic.wav');   // 実際のファイル名は半角スペース入り（アンダーバーではない）
    var DEFAULT_ICON = NORMAL_ICON;
    window.HARU_NOTIFICATION_ICONS = { normal: NORMAL_ICON, urgent: URGENT_ICON };
    var enabledCache;   // true / false / undefined（まだ決めていない）
    var lastChimeAt = 0;
    if (typeof window.playUpdateNoticeSound === 'function' && !window.playUpdateNoticeSound.__chimeTrack) {
        var origChime = window.playUpdateNoticeSound;
        window.playUpdateNoticeSound = function () { lastChimeAt = Date.now(); return origChime.apply(this, arguments); };
        window.playUpdateNoticeSound.__chimeTrack = true;
    }

    /* ---------- この端末だけの保存場所（IndexedDB） ---------- */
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
    function loadSetting() {
        return idbGet('notifEnabled').then(function (v) {
            enabledCache = (v === true || v === false) ? v : undefined;
            updateNotifButtonState();
        }).catch(function () { /* 無視 */ });
    }
    function saveSetting(v) {
        enabledCache = v;
        idbSet('notifEnabled', v).catch(function () { /* 無視 */ });
    }

    /* ---------- スマホ通知（push-notification-system.js）との連携 ---------- */
    function isMobileDevice() {
        var ua = navigator.userAgent || '';
        return /Android|iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
    }
    function pushReceiverOn() {
        try { return localStorage.getItem('pos_sync_push_receiver') === 'true'; } catch (e) { return false; }
    }
    function pushButton() { return document.getElementById('push-toggle-btn'); }
    function pushIsOn() {
        var b = pushButton();
        return !!(b && /ON/.test(b.innerText || '')) || pushReceiverOn();
    }
    function pushCanWork() {
        return 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';
    }
    // スマホ通知のボタンは、通知ボタンにまとめたので隠す（ボタン自体は動かし続ける）
    function hidePushButton() {
        var b = pushButton();
        if (b && !b.classList.contains('haru-push-btn-hidden')) b.classList.add('haru-push-btn-hidden');
    }

    /* ---------- ON/OFFの判定 ---------- */
    function osPermission() {
        return (typeof Notification !== 'undefined') ? Notification.permission : 'unsupported';
    }
    function isEnabled() {
        if (enabledCache === true) return true;
        if (enabledCache === false) return false;
        return osPermission() === 'granted';   // まだ決めていない端末は、OS通知が許可済みならON
    }
    window.isDesktopNotificationEnabled = isEnabled;

    /* ---------- 通知音 ---------- */
    // filefolder/ の通知音を鳴らす。鳴らせなかった（ファイルが無い等）場合は、これまでの音で代わりに知らせる
    var notifyAudio = null;
    function playFallbackChime() {
        try { if (typeof playUpdateNoticeSound === 'function') playUpdateNoticeSound(); else if (typeof playSound === 'function') playSound('click'); } catch (e) { /* 無視 */ }
    }
    function playNotifySound() {
        try {
            if (!notifyAudio) notifyAudio = new Audio(NOTIFY_SOUND_URL);
            notifyAudio.currentTime = 0;
            var p = notifyAudio.play();
            if (p && p.catch) p.catch(playFallbackChime);
        } catch (e) { playFallbackChime(); }
    }

    /* ---------- 画面上のお知らせ ---------- */
    function showInAppToast(title, body, iconUrl) {
        var wrap = document.getElementById('haru-notif-toast-wrap');
        if (!wrap) {
            wrap = document.createElement('div');
            wrap.id = 'haru-notif-toast-wrap';
            wrap.className = 'haru-notif-toast-wrap';
            document.body.appendChild(wrap);
        }
        while (wrap.children.length >= 3) wrap.removeChild(wrap.firstChild);

        var t = document.createElement('div');
        t.className = 'haru-notif-toast';
        if (iconUrl) {
            var img = document.createElement('img');
            img.className = 'haru-notif-toast-icon';
            img.src = iconUrl;
            img.alt = '';
            img.addEventListener('error', function () { img.remove(); });
            t.appendChild(img);
        }
        var box = document.createElement('div');
        box.className = 'haru-notif-toast-text';
        var ti = document.createElement('div');
        ti.className = 'haru-notif-toast-title';
        ti.textContent = title || '';
        var bo = document.createElement('div');
        bo.className = 'haru-notif-toast-body';
        bo.textContent = body || '';
        box.appendChild(ti); box.appendChild(bo);
        t.appendChild(box);
        var close = function () { if (t.parentNode) t.parentNode.removeChild(t); };
        t.addEventListener('click', close);
        wrap.appendChild(t);
        setTimeout(close, 8000);

        // 音とバイブレーション（端末の音量に従う。音量0なら鳴らない）
        // （アップデート通知など、直前に同じ通知音がすでに鳴っていれば、重ねて鳴らさない）
        if (Date.now() - lastChimeAt > 1500) playNotifySound();
        try { if (navigator.vibrate) navigator.vibrate([120, 60, 120]); } catch (e) { /* 無視 */ }
    }

    /* ---------- OS通知（画面が見えていない間） ---------- */
    function showOsNotification(title, body, iconUrl, urgent) {
        if (osPermission() !== 'granted') return;
        var options = { body: body || '', icon: iconUrl || DEFAULT_ICON, badge: iconUrl || DEFAULT_ICON, vibrate: urgent ? [300, 100, 300, 100, 300] : [120, 60, 120] };
        if (urgent) options.requireInteraction = true;   // 緊急は、閉じるまで画面に残す（パソコン）
        try {
            if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
                navigator.serviceWorker.getRegistration().then(function (reg) {
                    if (reg && reg.showNotification) return reg.showNotification(title, options);
                    var n = new Notification(title, options);
                    n.onclick = function () { window.focus(); n.close(); };
                }).catch(function () { /* 出せない端末は何もしない */ });
                return;
            }
        } catch (e) { /* 次へ */ }
        try {
            var n2 = new Notification(title, options);
            n2.onclick = function () { window.focus(); n2.close(); };
        } catch (e) { /* 出せない端末は何もしない */ }
    }

    // 使い方:
    //   fireDesktopNotification(title, body)                         … ふつう（register-icon）
    //   fireDesktopNotification(title, body, null, { urgent: true }) … 緊急（緊急用アイコン）
    //   fireUrgentNotification(title, body)                          … 上と同じ（短い書き方）
    window.fireDesktopNotification = function (title, body, iconUrl, opts) {
        if (!isEnabled()) return;
        var urgent = !!(opts && (opts.urgent === true || opts.level === 'urgent'));
        var icon = urgent ? URGENT_ICON : (iconUrl || DEFAULT_ICON);
        if (document.visibilityState === 'visible') {
            showInAppToast(title, body, icon);
            // 緊急は、パソコンでは画面を見ている間もOS通知（パソコン通知）を出す
            if (urgent && !isMobileDevice()) showOsNotification(title, body, icon, true);
        } else if (!pushReceiverOn()) showOsNotification(title, body, icon, urgent);   // スマホ通知がONなら、プッシュ通知が届くので重ねて出さない
    };

    window.fireUrgentNotification = function (title, body) {
        return window.fireDesktopNotification(title, body, null, { urgent: true });
    };

    /* ---------- ON/OFFボタン ---------- */
    window.enableDesktopNotifications = async function () {
        if (typeof playSound === 'function') playSound('click');
        var perm = osPermission();
        if (perm === 'default') {
            try { perm = await Notification.requestPermission(); } catch (e) { perm = osPermission(); }
        }
        saveSetting(true);
        updateNotifButtonState();

        // スマホ／タブレットでは、スマホ通知（プッシュ）も一緒にONにする
        if (isMobileDevice() && pushCanWork() && perm === 'granted' && pushButton() && !pushIsOn()) {
            pushButton().click();   // push-notification-system.js の「有効にする」処理（結果の案内もそちらが出す）
            setTimeout(updateNotifButtonState, 1500);
            setTimeout(updateNotifButtonState, 4000);
            return;
        }
        var msg = (perm === 'granted')
            ? '通知をONにしました。アプリを開いている間は画面の上に、画面を見ていない間はOSの通知でお知らせします。'
            : '通知をONにしました。この端末ではOSの通知が使えない（または許可されていない）ため、アプリを開いている間だけ、画面の上にお知らせします。';
        if (typeof showCustomConfirm === 'function') showCustomConfirm(msg, 'つうち を おん に し まし た。', function () {}, false);
    };
    window.disableDesktopNotifications = function () {
        if (typeof playSound === 'function') playSound('click');
        saveSetting(false);
        if (pushButton() && pushIsOn()) pushButton().click();   // スマホ通知もOFFにする
        updateNotifButtonState();
        setTimeout(updateNotifButtonState, 1500);
    };
    function updateNotifButtonState() {
        var btn = document.getElementById('notif-toggle-btn');
        if (!btn) return;
        hidePushButton();
        if (isEnabled()) {
            btn.innerText = (isMobileDevice() && pushIsOn())
                ? '🔔 通知: ON（スマホ通知も受け取る / タップでOFFにする）'
                : '🔔 通知: ON（タップでOFFにする）';
            btn.onclick = window.disableDesktopNotifications;
        } else {
            btn.innerText = '🔕 通知を有効にする';
            btn.onclick = window.enableDesktopNotifications;
        }
    }
    window.updateNotifButtonState = updateNotifButtonState;

    setInterval(updateNotifButtonState, 1500);
    loadSetting();
    updateNotifButtonState();
    window.addEventListener('load', function () { updateNotifButtonState(); setTimeout(updateNotifButtonState, 1500); });
    window.haruTestNotification = function () { window.fireDesktopNotification('🔔 テスト通知', 'この通知が見えていれば、設定は大丈夫です。'); };
    window.haruTestUrgentNotification = function () { window.fireUrgentNotification('🚨 緊急テスト通知', '緊急用のアイコンで表示されていれば大丈夫です。'); };
})();
