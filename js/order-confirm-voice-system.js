// ==========================================
// order-confirm-voice-system.js
// ------------------------------------------
// レジ画面のレシート（左側）の見出しの右に、「🗣 ご注文確認」ボタンを付ける。
// 押すと、いまカートに入っている注文内容を、音声で読み上げる。
//   例）「ご注文を確認します。おにぎり、2こ。お茶。ぜんぶで3点、合計、380円です。よろしいでしょうか？」
// ・読み上げ中にもう一度押すと、読み上げを止める。
// ・カートが空の時は「商品がまだありません」と案内する。
// ・商品が多い時は、最初の12点だけ読み上げ、残りは「ほか〇点」にまとめる。
// ・合計金額は、画面の「合計金額」に出ている金額（値引き・ポイント適用後）をそのまま読み上げる。
//
// register.js は編集せず、DOMにボタンを足すだけ。cart（カート）と speak() を使う。
// index_min.html の一番最後で読み込むこと。
// ==========================================
(function orderConfirmVoice() {
    'use strict';
    if (window.__orderConfirmVoiceLoaded) return;
    window.__orderConfirmVoiceLoaded = true;

    var BTN_ID = 'order-confirm-btn';
    var MAX_ITEMS = 12;
    var speakingByUs = false;
    var releaseTimer = null;

    function currentTotalYen() {
        var el = document.getElementById('display-total');
        if (el) {
            var n = parseInt(String(el.textContent || '').replace(/[^0-9\-]/g, ''), 10);
            if (!isNaN(n)) return n;
        }
        var sum = 0;
        (typeof cart !== 'undefined' ? cart : []).forEach(function (it) { sum += (it.price || 0) * (it.qty || 0); });
        return sum;
    }

    function buildText() {
        var items = (typeof cart !== 'undefined' && Array.isArray(cart)) ? cart : [];
        if (items.length === 0) return 'しょうひん が まだ あり ませ ん';

        var parts = ['ごちゅうもん を かくにん し ます。'];
        var shown = items.slice(0, MAX_ITEMS);
        shown.forEach(function (it) {
            var name = (it.name === '名無しの商品') ? 'ななしのしょうひん' : it.name;
            parts.push((it.qty > 1) ? (name + '、 ' + it.qty + ' こ。') : (name + '。'));
        });
        var rest = items.length - shown.length;
        if (rest > 0) parts.push('ほか、 ' + rest + ' てん。');

        var totalQty = 0;
        items.forEach(function (it) { totalQty += (it.qty || 0); });
        parts.push('ぜんぶ で ' + totalQty + ' てん、 ごうけい、 ' + currentTotalYen() + ' えん です。');
        parts.push('よろしい でしょう か？');
        return parts.join(' ');
    }

    function onClick() {
        try { if (typeof playSound === 'function') playSound('click'); } catch (e) { /* 無視 */ }

        // 読み上げ中にもう一度押したら止める
        if (speakingByUs && window.speechSynthesis && window.speechSynthesis.speaking) {
            window.speechSynthesis.cancel();
            speakingByUs = false;
            return;
        }
        if (typeof speak !== 'function') return;
        speak(buildText());

        speakingByUs = true;
        clearTimeout(releaseTimer);
        // 読み上げが終わったら「読み上げ中」の印を外す（終了を検知できない環境のため、定期的に確認）
        (function watch() {
            releaseTimer = setTimeout(function () {
                if (window.speechSynthesis && window.speechSynthesis.speaking) watch();
                else speakingByUs = false;
            }, 800);
        })();
    }

    function ensureButton() {
        if (document.getElementById(BTN_ID)) return;
        var header = document.querySelector('#register-screen .receipt-header');
        if (!header) return;
        header.classList.add('has-order-confirm-btn');
        var btn = document.createElement('button');
        btn.id = BTN_ID;
        btn.type = 'button';
        btn.className = 'order-confirm-btn';
        btn.textContent = '🗣 ご注文確認';
        btn.addEventListener('click', onClick);
        header.appendChild(btn);
    }

    ensureButton();
    setInterval(ensureButton, 1500);   // 画面の作り直しでボタンが消えても付け直す
    window.haruOrderConfirmSpeak = onClick;
})();
