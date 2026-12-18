// ==========================================
// manager-auth-local-system.js（Firebase方式に戻し、オフライン時は店長認証を止める版）
// ------------------------------------------
// ・店長認証は、これまで通り firebase-manager-auth.js（Firebase Auth）の仕組みで行う。
//   この端末の中での照合（担当者バーコードとの照合）は、もう行わない。
// ・ネットが無い（オフライン）時は、店長認証はできない。
//     - 認証画面で認証しようとしても「オフラインでは店長認証できません」と出して通さない
//     - すでに認証済みでも、オフラインの間は「未認証」として扱う
//   ※店長認証が必要な画面（商品管理・顧客管理・担当者管理・データ管理など）は、オフライン中は開けない。
//   ※それ以外（会計・レジ・客用画面など）は、オフラインでもアプリを開いた時からそのまま使える
//     （画面そのもののオフライン起動は sw.js、バックアップは offline-support-system.js が担当）。
// ・firebase-manager-auth.js や auth-system.js は編集せず、後から包んで（ラップして）使う方式。
//   firebase-manager-auth.js が少し遅れて関数を入れ直すことがあるため、入れ直されたら包み直す。
// index_min.html の一番最後で読み込むこと。
// ==========================================
(function managerAuthOfflineGuard() {
    'use strict';
    if (window.__managerAuthLocalLoaded) return;
    window.__managerAuthLocalLoaded = true;

    var OFFLINE_MSG = 'オフラインでは店長認証できません（ネットにつないでください）';

    // 担当者管理画面の安全装置（clerk-screen-auth-guard-system.js）が参照する。
    // 「店長」の判定はこれまでと同じ（名前に「店長」／店長の印）。認証の照合には使わない。
    function isManagerClerk(c) {
        if (!c) return false;
        if (c.isManager === true || c.manager === true || c.isManager === 'true' || c.role === 'manager') return true;
        return !!(c.name && String(c.name).indexOf('店長') !== -1);
    }
    window.haruManagerClerks = function () {
        try {
            return (typeof clerks !== 'undefined' && Array.isArray(clerks)) ? clerks.filter(function (c) { return isManagerClerk(c) && c.barcode; }) : [];
        } catch (e) { return []; }
    };

    function showOfflineError() {
        try { if (typeof playSound === 'function') playSound('error'); } catch (e) { /* 無視 */ }
        var err = document.getElementById('manager-auth-error');
        if (err) { err.textContent = OFFLINE_MSG; err.style.display = 'block'; }
        var inputEl = document.getElementById('manager-auth-input');
        if (inputEl) { inputEl.value = ''; }
        try { if (typeof speak === 'function') speak('おふらいん では てんちょう にんしょう できま せん'); } catch (e) { /* 無視 */ }
    }

    function wrap() {
        var v = window.verifyManagerAuth;
        if (typeof v === 'function' && !v.__offlineGuard) {
            var wrappedVerify = function () {
                if (!navigator.onLine) { showOfflineError(); return; }
                return v.apply(this, arguments);
            };
            wrappedVerify.__offlineGuard = true;
            window.verifyManagerAuth = wrappedVerify;
        }
        var a = window.isManagerAuthorized;
        if (typeof a === 'function' && !a.__offlineGuard) {
            var wrappedAuth = function () {
                if (!navigator.onLine) return false;
                return a.apply(this, arguments);
            };
            wrappedAuth.__offlineGuard = true;
            window.isManagerAuthorized = wrappedAuth;
        }
    }
    wrap();
    // firebase-manager-auth.js が少しあとに関数を入れ直す場合に備えて、包み直す
    setInterval(wrap, 300);

    // 認証画面を開いた時、前回のオフライン用メッセージが残らないようにする（オンラインに戻った時）
    window.addEventListener('online', function () {
        var err = document.getElementById('manager-auth-error');
        if (err && err.textContent === OFFLINE_MSG) { err.textContent = 'バーコードが一致しません'; err.style.display = 'none'; }
    });
})();
