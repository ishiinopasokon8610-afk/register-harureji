// ==========================================
// payment-method-key-system.js
// ------------------------------------------
// お会計の「お支払い」画面で、キーボードの数字キー（テンキーも可）で支払方法を選ぶ。
//   1 = 現金 ／ 2 = クレジット ／ 3 = QR決済
// 現金を選んだあとの数字は、そのまま「お預かり金額」の入力になる。
// 選び直す時は、金額が空の状態で BackSpace を押してから、1〜3。
// （ボタンや金額欄をタップした場合も、選び終わったものとして扱う）
// index_min.html の register.js / ui.js より後ろで読み込むこと。
// ==========================================
(function paymentMethodKey() {
    'use strict';
    if (window.__payMethodKeyLoaded) return;
    window.__payMethodKeyLoaded = true;

    var BUTTONS = { '1': 'btn-cash', '2': 'btn-credit', '3': 'btn-qr' };
    var chosen = false;   // 今のお支払い画面で、支払方法を選び終わったか

    function payStepShown() {
        var el = document.getElementById('checkout-step-pay');
        return !!(el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
    }
    // お支払い画面が閉じたら、次の会計のために「選ぶ前」に戻す
    setInterval(function () { if (!payStepShown()) chosen = false; }, 100);

    window.addEventListener('pointerdown', function (e) {
        if (e.target && e.target.closest && e.target.closest('#checkout-step-pay .pay-btn, #deposit-input, #checkout-step-pay .preset-btn')) chosen = true;
    }, true);

    window.addEventListener('keydown', function (e) {
        if (e.ctrlKey || e.altKey || e.metaKey || !payStepShown()) return;
        var deposit = document.getElementById('deposit-input');
        var cash = document.getElementById('btn-cash');
        var cashSelected = !!(cash && cash.classList.contains('selected'));

        if (e.key === 'Backspace') {
            if (!cashSelected || !deposit || deposit.value === '') chosen = false;
            return;
        }
        var m = /^(?:Digit|Numpad)([123])$/.exec(e.code || '');
        var key = BUTTONS[e.key] ? e.key : (m && !e.shiftKey && e.key === 'Process' ? m[1] : '');
        if (!key) return;
        if (chosen && cashSelected) return;   // 現金を選んだあとは、金額の入力

        var btn = document.getElementById(BUTTONS[key]);
        if (!btn || btn.disabled || !btn.getClientRects().length) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        btn.click();
        chosen = true;
        if (key === '1') { if (deposit) deposit.focus(); }
        else if (document.activeElement === deposit) deposit.blur();
    }, true);

    // ボタンに番号を表示する（文字は書き換えないので、言語切り替えに影響しない）
    var style = document.createElement('style');
    style.textContent = '#btn-cash::before{content:"1 ";opacity:.6}#btn-credit::before{content:"2 ";opacity:.6}#btn-qr::before{content:"3 ";opacity:.6}';
    document.head.appendChild(style);
})();
