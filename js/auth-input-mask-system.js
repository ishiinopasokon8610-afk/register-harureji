// ==========================================
// auth-input-mask-system.js
// ------------------------------------------
// 店長認証・店員認証などの「バーコード／パスワード入力欄」で、入力中の文字を
// 「●●●●」と伏せ字にする（type="text"＋CSSで伏せ字。パスワードマネージャーを起動させない）（後ろから画面をのぞかれても読み取れないように）。
// バーコードスキャナーで読み取る場合も、そのまま使える。
//
// 対象：店長認証、お会計履歴の認証、担当者ログイン、店員認証（返金など）、一時停止の解除
// 店員認証の画面などは使うたびに作られることがあるため、後から追加されたものも自動で対象にする。
// index_min.html の一番最後で読み込むこと。
// ==========================================
(function authInputMask() {
    'use strict';
    if (window.__authInputMaskLoaded) return;
    window.__authInputMaskLoaded = true;

    var IDS = [
        'manager-auth-input',
        'history-auth-input',
        'staff-login-barcode-input',
        'haru-staff-auth-input',
        'pause-jan-input'
    ];

    function mask(el) {
        if (!el || el.dataset.authMasked) return;
        el.dataset.authMasked = '1';
        // 【変更】type="password" にすると、ブラウザの「パスワードを保存／自動入力」が起動してしまう。
        // そのため普通の文字入力欄（type="text"）のまま、CSS（style.css の .auth-masked）で
        // 入力した文字を「●」で伏せ表示にする。
        try { el.type = 'text'; } catch (e) { /* 無視 */ }
        el.classList.add('auth-masked');
        // ブラウザ・パスワードマネージャーの保存／自動入力を出さない
        el.setAttribute('autocomplete', 'off');
        el.setAttribute('name', 'no-save-' + (el.id || 'auth'));
        el.setAttribute('autocapitalize', 'off');
        el.setAttribute('autocorrect', 'off');
        el.setAttribute('spellcheck', 'false');
        el.setAttribute('data-lpignore', 'true');       // LastPass
        el.setAttribute('data-1p-ignore', 'true');      // 1Password
        el.setAttribute('data-bwignore', 'true');       // Bitwarden
        el.setAttribute('data-form-type', 'other');     // Dashlane など
    }

    function scan() {
        IDS.forEach(function (id) { mask(document.getElementById(id)); });
    }

    function start() {
        scan();
        new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
