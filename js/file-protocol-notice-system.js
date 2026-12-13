// ==========================================
// file-protocol-notice-system.js
// ------------------------------------------
// file:// （index.html を直接ダブルクリック）で開いた時の対応を、このファイルにまとめたもの。
// ① history.pushState / replaceState が file:// で例外を出しても、後の処理が止まらないようにする。
// ② 「file://からではログインできません」の案内を、初回だけ出す。
// ①があるため、index_min.html では他の js/ ファイルより「先」に読み込むこと。
// ==========================================

/* ---------- ① history の安全対策（旧 file-protocol-safety-fix.js） ---------- */
(function makeHistoryApiSafeForFileProtocol() {
    ['pushState', 'replaceState'].forEach((methodName) => {
        const original = history[methodName];
        if (typeof original !== 'function' || original.__tpFileSafePatched) return;

        function safeMethod(...args) {
            try {
                return original.apply(history, args);
            } catch (e) {
                // file:// 環境などでブロックされた場合は、ここで静かに諦める。
                // ページの表示・動作には影響させない（URLのハッシュ表示だけが
                // 変わらない、という見た目上の差にとどめる）。
                console.warn(`[file-protocol-safety-fix] history.${methodName}() が失敗したため無視しました:`, e);
                return undefined;
            }
        }
        safeMethod.__tpFileSafePatched = true;
        history[methodName] = safeMethod;
    });
})();

/* ---------- ② 初回の案内 ---------- */
(function fileProtocolNotice() {
    'use strict';
    if (window.location.protocol !== 'file:') return;
    if (window.__fileProtocolNoticeLoaded) return;
    window.__fileProtocolNoticeLoaded = true;

    var KEY = 'pos_file_protocol_notice_shown';
    var SITE_URL = 'https://ishiinopasokon8610-afk.github.io/register-harureji/';

    try { if (localStorage.getItem(KEY) === '1') return; } catch (e) { /* 読めない場合は表示する */ }

    function show() {
        try { localStorage.setItem(KEY, '1'); } catch (e) { /* 無視 */ }
        // ページの表示が終わってから出す（alertは出ている間、画面の描画を止めるため）
        window.alert('file://からではサイトにログインできません。\n' + SITE_URL + '\nからログインしてください。');
    }

    if (document.readyState === 'complete') setTimeout(show, 300);
    else window.addEventListener('load', function () { setTimeout(show, 300); });
})();
