// ==========================================
// customer-screen-offline-guard-system.js
// ------------------------------------------
// ネットが無い（オフライン）間は、客用画面（customer-screen）を開けないようにする。
// ・ホームの「客用画面を開く」ボタン（openCustomerScreen）も、
//   画面の切り替え（showScreen('customer-screen')）経由の開き方（客用ディスプレイ端末の自動表示・履歴・#… など）も止める。
// ・止めた時は「オフラインでは客用画面を開けません」とお知らせを出す。
// ・すでに客用画面が開いている最中にオフラインになった場合は、お客様の画面が突然消えないよう、そのまま閉じない。
// ・ネットが戻れば、また開ける。
//
// 既存のファイルは編集せず、後から包む（ラップする）方式。他のファイルが入れ直した時は包み直す。
// index_min.html の一番最後で読み込むこと。
// ==========================================
(function customerScreenOfflineGuard() {
    'use strict';
    if (window.__customerScreenOfflineGuardLoaded) return;
    window.__customerScreenOfflineGuardLoaded = true;

    var SCREEN_ID = 'customer-screen';
    var MSG = 'オフラインでは客用画面を開けません（ネットにつないでください）';
    var lastNoticeAt = 0;

    function notify() {
        var now = Date.now();
        if (now - lastNoticeAt < 1500) return;   // 連続で押しても、お知らせが重ならないように
        lastNoticeAt = now;
        try { if (typeof playSound === 'function') playSound('error'); } catch (e) { /* 無視 */ }
        try {
            if (typeof showCustomConfirm === 'function') {
                showCustomConfirm(MSG, 'おふらいん では きゃくよう がめん を ひらけ ませ ん', function () {}, false);
                return;
            }
        } catch (e) { /* 無視 */ }
        try { alert(MSG); } catch (e) { /* 無視 */ }
    }

    function wrap() {
        var f = window.openCustomerScreen;
        if (typeof f === 'function' && !f.__offlineGuard) {
            var w = function () {
                if (!navigator.onLine) { notify(); return; }
                return f.apply(this, arguments);
            };
            w.__offlineGuard = true;
            window.openCustomerScreen = w;
        }
        var s = window.showScreen;
        if (typeof s === 'function' && !s.__customerOfflineGuard) {
            var ws = function (screenId) {
                if (screenId === SCREEN_ID && !navigator.onLine) { notify(); return; }
                return s.apply(this, arguments);
            };
            // 他のファイルが付けた印（__clerkGuard など）を引き継ぐ
            Object.keys(s).forEach(function (k) { try { ws[k] = s[k]; } catch (e) { /* 無視 */ } });
            ws.__customerOfflineGuard = true;
            window.showScreen = ws;
        }
    }
    wrap();
    setInterval(wrap, 300);   // 他のファイルが関数を入れ直しても、包み直す
})();
