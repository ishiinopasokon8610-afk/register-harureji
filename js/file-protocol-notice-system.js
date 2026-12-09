// ==========================================
// file-protocol-notice-system.js
// ------------------------------------------
// パソコンのファイルを直接開いた（アドレスが file:// で始まる）場合、
// このサイトにはログインできないため、Chrome標準のポップアップ（alert）で案内を出す。
// 表示するのは初回だけ（表示した時点で記録し、2回目以降は出さない）。
//
// ※ 記録はこの端末のブラウザの中（localStorage）に残る。
//   ブラウザのデータを消した場合は、もう一度、初回として表示される。
// index_min.html の一番最後で読み込むこと。
// ==========================================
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
