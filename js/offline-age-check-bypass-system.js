// ==========================================
// offline-age-check-bypass-system.js
// ------------------------------------------
// オフライン（ネットが無い）時の、年齢確認・詐欺注意の確認を、「店員が見極める」形にする。
//
// 【これまで】年齢確認が必要な商品を追加すると、お客様用の画面（別の端末）に確認画面を出して、
//   お客様が押した結果が戻ってくるのを待つ。ネットが無いと、この「別の端末とのやり取り」ができず、
//   商品を追加できなくなってしまう。
//
// 【オフライン時の動き】
//   ・年齢確認が必要な商品：「身分証明書などで、年齢を確認できましたか？」と店員に聞く。
//       「確認できた」→ そのまま商品をカートに入れる / 「やめる」→ 追加しない。
//   ・詐欺注意が必要な商品：「お客様に口頭で注意をお伝えしましたか？」と店員に聞く。同じく、はい／やめる。
//   ・オンラインの時は、これまで通り（お客様画面での確認）。
//
// register.js は編集せず、checkAndAddToCart() を包んで、オフラインの時だけ動きを変える。
// index_min.html の一番最後で読み込むこと。
// ==========================================
(function offlineAgeCheckBypass() {
    'use strict';
    if (window.__offlineAgeCheckBypassLoaded) return;
    window.__offlineAgeCheckBypassLoaded = true;

    function addDirect(prod) {
        try {
            if (typeof addToCart === 'function') addToCart(prod.name, prod.price, prod.taxRate, prod.genre);
            if (typeof focusJanInput === 'function') focusJanInput();
        } catch (e) { console.warn('[offline-age-check] カートへの追加に失敗しました:', e); }
    }

    function askStaff(text, voice, onYes) {
        try { if (typeof playSound === 'function') playSound('click'); } catch (e) { /* 無視 */ }
        if (typeof showCustomConfirm !== 'function') { onYes(); return; }
        showCustomConfirm(text, voice, function (res) {
            if (res) onYes();
            else if (typeof focusJanInput === 'function') focusJanInput();
        }, true);
    }

    function hook() {
        if (typeof window.checkAndAddToCart !== 'function') { setTimeout(hook, 300); return; }
        if (window.checkAndAddToCart.__offlineAge) return;
        var original = window.checkAndAddToCart;
        var wrapped = function (prod) {
            if (!navigator.onLine && prod) {
                if (prod.ageCheck && !(typeof ageVerifiedCurrentTransaction !== 'undefined' && ageVerifiedCurrentTransaction)) {
                    try { if (typeof incrementProductUsageCount === 'function') incrementProductUsageCount(prod); } catch (e) { /* 無視 */ }
                    askStaff('📴 オフラインのため、年齢確認は店員が行います。\n「' + prod.name + '」の購入について、身分証明書などで年齢を確認できましたか？',
                        'おふらいん の ため、 ねんれい かくにん は てんいん が おこない ます。 みぶん しょうめいしょ など で かくにん できま した か',
                        function () {
                            try { if (typeof ageVerifiedCurrentTransaction !== 'undefined') ageVerifiedCurrentTransaction = true; } catch (e) { /* 無視 */ }
                            addDirect(prod);
                        });
                    return;
                }
                if (prod.fraudCheck && !(typeof fraudWarningAcknowledgedCurrentTransaction !== 'undefined' && fraudWarningAcknowledgedCurrentTransaction)) {
                    try { if (typeof incrementProductUsageCount === 'function') incrementProductUsageCount(prod); } catch (e) { /* 無視 */ }
                    askStaff('📴 オフラインのため、詐欺注意の確認は店員が行います。\n「' + prod.name + '」について、お客様に口頭で注意をお伝えしましたか？',
                        'おふらいん の ため、 さぎ ちゅうい の かくにん は てんいん が おこない ます。 おきゃくさま に ちゅうい を おつたえ しまし た か',
                        function () {
                            try { if (typeof fraudWarningAcknowledgedCurrentTransaction !== 'undefined') fraudWarningAcknowledgedCurrentTransaction = true; } catch (e) { /* 無視 */ }
                            addDirect(prod);
                        });
                    return;
                }
            }
            return original.apply(this, arguments);
        };
        wrapped.__offlineAge = true;
        window.checkAndAddToCart = wrapped;
    }
    hook();
})();
