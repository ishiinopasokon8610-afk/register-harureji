// ==========================================
// auth-sound-and-sales-guard-system.js
// ------------------------------------------
// ① お会計履歴の認証が終わったあと、成功音（ぴろーん）が2回鳴る不具合を直す。
//    【原因】履歴認証の入力欄は、Enterを押すと「HTMLに直接書かれた処理」と
//    「JSで付けた処理」の両方が動き、認証（verifyHistoryAuth）が2回実行されていた。
//    → 認証が成功した直後の1秒間は、2回目の実行を無視する。
//
// ② 「売上管理・精算」を押したとき、権限が無くても「売上管理画面です」と
//    音声が流れてしまう不具合を直す。
//    【原因】画面を開く前に音声案内を流す作りになっていて、そのあとで権限チェックに
//    弾かれていた。→ 画面を開く前に権限を確認し、権限が無ければ音声は流さずに
//    「権限がありません」と知らせる。
//
// ③ 売上分析・売上管理などを開くときに、エラー音が「ブーブー」と2回重なる件を「ブー」1回にする。
//
// 既存のファイルは編集せず、後から読み込んで上書きするフック方式。
// index_min.html の一番最後で読み込むこと。
// ==========================================
(function authSoundAndSalesGuard() {
    'use strict';
    if (window.__authSoundSalesGuardLoaded) return;
    window.__authSoundSalesGuardLoaded = true;

    /* ---------- ① 履歴認証の二重実行を止める ---------- */
    function hookHistoryAuth() {
        if (typeof window.verifyHistoryAuth !== 'function') { setTimeout(hookHistoryAuth, 300); return; }
        if (window.verifyHistoryAuth.__onceGuard) return;
        var original = window.verifyHistoryAuth;
        var lastOkAt = 0;
        var wrapped = function () {
            if (Date.now() - lastOkAt < 1000) return;   // 成功した直後の2回目は無視
            var result = original.apply(this, arguments);
            var modal = document.getElementById('history-auth-modal');
            if (modal && modal.style.display === 'none') lastOkAt = Date.now();   // 認証画面が閉じた＝成功
            return result;
        };
        wrapped.__onceGuard = true;
        window.verifyHistoryAuth = wrapped;
    }
    hookHistoryAuth();

    /* ---------- 権限なしの知らせ：音は「ブー」を1回だけ ---------- */
    // 音の仕組み（playSound）の中身が見えないため、ポップアップなどが別に鳴らす音も含めて
    // 知らせが出ている間（約1.3秒）は playSound を止め、代わりにここで「ブー」を1回だけ鳴らす。
    var muteTimer = null;
    var savedPlaySound = null;
    function singleBuzz() {
        try {
            var Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return;
            var ctx = new Ctx();
            var osc = ctx.createOscillator();
            var gain = ctx.createGain();
            // 音程を下げると「おなら」っぽくなるので、高さは一定の四角波にする
            osc.type = 'square';
            osc.frequency.setValueAtTime(240, ctx.currentTime);
            gain.gain.setValueAtTime(0.0001, ctx.currentTime);
            gain.gain.linearRampToValueAtTime(0.09, ctx.currentTime + 0.01);
            gain.gain.setValueAtTime(0.09, ctx.currentTime + 0.16);
            gain.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.2);
            osc.connect(gain); gain.connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + 0.22);
            setTimeout(function () { try { ctx.close(); } catch (e) { /* 無視 */ } }, 700);
        } catch (e) { /* 音が出せなくても動作には影響しない */ }
    }
    function denyOnce() {
        if (savedPlaySound === null) savedPlaySound = window.playSound;
        window.playSound = function () {};
        clearTimeout(muteTimer);
        muteTimer = setTimeout(function () {
            window.playSound = savedPlaySound;
            savedPlaySound = null;
        }, 1300);
        singleBuzz();
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm('この画面を開く権限がありません。店長にご相談ください。', 'この がめん を ひらく けんげん が あり ませ ん。', function () {}, false);
        }
    }

    /* ---------- ② 売上管理・売上分析を開く前に権限を確認する ---------- */
    function guardScreenOpener(fnName, screenId) {
        function hook() {
            if (typeof window[fnName] !== 'function') { setTimeout(hook, 300); return; }
            if (window[fnName].__permGuard) return;
            var original = window[fnName];
            var wrapped = function () {
                try {
                    if (typeof isLoggedIn === 'function' && isLoggedIn() &&
                        typeof canAccessScreen === 'function' && !canAccessScreen(screenId)) {
                        denyOnce();
                        return;
                    }
                } catch (e) { /* 判定に失敗したら、これまで通りの動きにする */ }

                // 画面が実際に開けなかった場合（未ログインでログイン画面に止められた等）は、
                // 本体が流す音声案内（「〇〇画面です」）を流さない。開けた時だけ、あとから流す。
                var origSpeak = window.speak;
                var spoken = [];
                var result;
                try {
                    window.speak = function () { spoken.push(arguments); };
                    result = original.apply(this, arguments);
                } finally {
                    window.speak = origSpeak;
                }
                var scr = document.getElementById(screenId);
                if (scr && scr.classList.contains('active') && typeof origSpeak === 'function') {
                    spoken.forEach(function (args) { origSpeak.apply(null, args); });
                }
                return result;
            };
            wrapped.__permGuard = true;
            window[fnName] = wrapped;
        }
        hook();
    }
    guardScreenOpener('openSalesMgmtScreen', 'sales-mgmt-screen');
    guardScreenOpener('openAnalyticsScreen', 'analytics-screen');

    /* ---------- ③ エラー音「ブーブー」を「ブー」1回にする ---------- */
    // 権限が無い画面（売上分析・売上管理など）を開こうとすると、画面を開く処理・権限チェック・
    // ポップアップがそれぞれエラー音を鳴らして「ブーブー」と重なっていた。
    // エラー音は、直前に鳴らしてから1.5秒以内なら2回目を鳴らさない。
    function hookErrorSound() {
        if (typeof window.playSound !== 'function') { setTimeout(hookErrorSound, 300); return; }
        if (window.playSound.__errDedupe) return;
        var original = window.playSound;
        var lastErrorAt = 0;
        var wrapped = function (type) {
            if (type === 'error') {
                var now = Date.now();
                if (now - lastErrorAt < 1500) return;
                lastErrorAt = now;
            }
            return original.apply(this, arguments);
        };
        wrapped.__errDedupe = true;
        window.playSound = wrapped;
    }
    hookErrorSound();
})();
