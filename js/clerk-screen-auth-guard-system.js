// ==========================================
// clerk-screen-auth-guard-system.js
// ------------------------------------------
// 担当者管理画面（clerk-screen）を開く時に、店長認証を必須にする。
//
// ・どこから開こうとしても（ホームのボタン・画面の履歴・アドレスの #… など）、
//   showScreen('clerk-screen') を止めて、店長認証の画面を出す。
//   認証が成功したら、そのまま担当者管理画面が開く。
// ・店長認証に使うのは、これまで通り、担当者管理で「店長」になっている担当者のバーコード
//   （auth-system.js の verifyManagerAuth）。
// ・【ロックされないための安全装置】店長のバーコードが1つも登録されていない場合は、
//   認証できる人がいなくなってしまうので、認証なしで開ける（最初の登録のため）。
//
// auth-system.js は編集せず、後から読み込んでフックする方式。
// index_min.html の auth-system.js より後ろ（一番最後でよい）で読み込むこと。
// ==========================================
(function clerkScreenAuthGuard() {
    'use strict';
    if (window.__clerkScreenAuthGuardLoaded) return;
    window.__clerkScreenAuthGuardLoaded = true;

    var SCREEN_ID = 'clerk-screen';
    var TARGET = 'clerk';
    var passOnce = false;   // 認証を通った直後の1回だけ、そのまま開く

    function hasManagerBarcode() {
        // 店長の判定は manager-auth-local-system.js と同じもの（名前に「店長」／店長の印が付いた担当者）
        if (typeof window.haruManagerClerks === 'function') return window.haruManagerClerks().length > 0;
        try {
            return (typeof clerks !== 'undefined' && Array.isArray(clerks)) &&
                clerks.some(function (c) { return c && c.barcode && c.name && String(c.name).indexOf('店長') !== -1; });
        } catch (e) { return false; }
    }

    function hookShowScreen() {
        if (typeof window.showScreen !== 'function') { setTimeout(hookShowScreen, 300); return; }
        if (window.showScreen.__clerkGuard) return;
        var original = window.showScreen;
        var wrapped = function (screenId) {
            if (screenId === SCREEN_ID) {
                if (passOnce) {
                    passOnce = false;
                } else if (hasManagerBarcode()) {
                    if (typeof requestManagerAuth === 'function') requestManagerAuth(TARGET);
                    return;   // 認証が終わるまで、画面は開かない
                }
            }
            return original.apply(this, arguments);
        };
        wrapped.__clerkGuard = true;
        window.showScreen = wrapped;
    }
    hookShowScreen();

    // 認証が成功した時（auth-system.js の openManagerAuthTarget）に、担当者管理画面を開く
    function hookOpenTarget() {
        if (typeof window.openManagerAuthTarget !== 'function') { setTimeout(hookOpenTarget, 300); return; }
        if (window.openManagerAuthTarget.__clerkGuard) return;
        var original = window.openManagerAuthTarget;
        var wrapped = function (target) {
            if (target === TARGET) {
                passOnce = true;
                if (typeof window.showScreen === 'function') window.showScreen(SCREEN_ID);
                passOnce = false;
                return;
            }
            return original.apply(this, arguments);
        };
        wrapped.__clerkGuard = true;
        window.openManagerAuthTarget = wrapped;
    }
    hookOpenTarget();
})();
