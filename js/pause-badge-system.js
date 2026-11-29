// ==========================================
// pause-badge-system.js
// ------------------------------------------
// 【これまで】レジ休止中は、どの画面でも全画面の「レジ休止中（バーコードをスキャン）」が出て、
//   ほかの画面（顧客管理・商品管理・履歴など）が何も操作できなかった。
//
// 【この機能】レジ休止中でも、ほかの操作ができるようにする。
//  ・休止中は、画面の右上に小さな「☕ レジ休止中」のボタンだけを出す
//  ・そのボタンを押すと、レジ画面（#register）へ移動して、スキャン画面（店員・店長のバーコードで休止を解除）が出る
//  ・スキャン画面の右上の × を押すと、ボタンを押す前にいた画面へ戻って、また右上のボタンに戻る
//  ・客用の画面（「ただいまレジ休止中です」）は、これまでどおり
//  ・タッチパネル・セルフレジ・券売機などの画面には、右上のボタンは出さない
//  ・レジ画面そのものは、休止の意味がなくならないよう、全画面のスキャン画面にする。
//    その × を押すと、ボタンを押す前にいた画面へ戻る（レジ画面で休止にした場合はホーム画面）
//    ※ボタンを押したとき、レジ画面へ移動せず、その場にスキャン画面を出したいときは、下の BADGE_JUMPS_TO_REGISTER を false にする
//    ※レジ画面でも、他の画面と同じ「右上のボタン」にしたいときは、下の BLOCK_REGISTER_SCREEN を false にする
//
// ui.js の updatePauseUI() を安全にラップして実現する（ui.js・register.js は直接編集しない）。
// ==========================================
(function pauseBadgeSystem() {
    'use strict';
    if (window.haruPauseBadge) return;

    const BLOCK_REGISTER_SCREEN = true;   // レジ画面では全画面のスキャン画面のままにする（false で他の画面と同じ扱い）
    const BADGE_JUMPS_TO_REGISTER = true; // 右上のボタンを押したら、レジ画面（#register）へ移動する（false でその場にスキャン画面）
    const $ = id => document.getElementById(id);

    let expanded = false;       // スキャン画面を開いているか（右上のボタンを押した状態）
    let lastScreenId = '';
    let returnScreenId = '';    // 右上のボタンを押す前にいた画面（× で戻る先）

    // ---------- 画面の部品 ----------
    function ensureStyle() {
        if ($('haru-pause-badge-style')) return;
        const st = document.createElement('style');
        st.id = 'haru-pause-badge-style';
        st.textContent =
            '#haru-pause-badge { position:fixed; top:8px; right:10px; z-index:9500; display:none; align-items:center; gap:6px;' +
            ' min-height:40px; padding:0 16px; border:none; border-radius:20px; background:#ff9800; color:#fff; font-size:15px; font-weight:700;' +
            ' box-shadow:0 2px 10px rgba(0,0,0,.35); cursor:pointer; touch-action:manipulation; }' +
            '#haru-pause-badge:active { transform:scale(.96); }' +
            '#haru-pause-close { position:absolute; top:12px; right:14px; z-index:1; display:none; width:52px; height:52px; padding:0;' +
            ' border:none; border-radius:50%; background:#fff; color:#333; font-size:30px; line-height:52px; text-align:center; font-weight:700;' +
            ' box-shadow:0 2px 10px rgba(0,0,0,.4); cursor:pointer; touch-action:manipulation; }';
        document.head.appendChild(st);
    }

    function ensureBadge() {
        let b = $('haru-pause-badge');
        if (b) return b;
        b = document.createElement('button');
        b.id = 'haru-pause-badge';
        b.type = 'button';
        b.textContent = '☕ レジ休止中';
        b.addEventListener('click', openScan);
        document.body.appendChild(b);
        return b;
    }

    function ensureCloseBtn() {
        let c = $('haru-pause-close');
        if (c) return c;
        const overlay = $('pause-overlay');
        if (!overlay) return null;
        c = document.createElement('button');
        c.id = 'haru-pause-close';
        c.type = 'button';
        c.setAttribute('aria-label', '閉じる');
        c.textContent = '×';
        c.addEventListener('click', closeScan);
        overlay.appendChild(c);
        return c;
    }

    // ---------- 状態 ----------
    const isShown = id => {
        const el = $(id);
        if (!el) return false;
        const cs = getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden';
    };

    // 右上のボタンを出さない画面（客用・タッチパネル・セルフレジ・券売機・ログイン画面など）
    function isHiddenScreen() {
        try {
            if (typeof isBadgeHiddenScreen === 'function' && isBadgeHiddenScreen()) return true;
        } catch (e) { /* 無視 */ }
        return ['touch-panel-overlay', 'seat-guide-overlay', 'self-checkout-root', 'ticket-machine-root', 'staff-login-modal', 'orientation-overlay']
            .some(isShown);
    }

    function isPaused() {
        try { return typeof isRegisterPaused !== 'undefined' && !!isRegisterPaused; } catch (e) { return false; }
    }

    function setDisplay(el, value) {
        if (el && el.style.display !== value) el.style.display = value;
    }

    function sync() {
        ensureStyle();
        const badge = ensureBadge();
        const closeBtn = ensureCloseBtn();
        const overlay = $('pause-overlay');

        const activeScreen = document.querySelector('.screen.active');
        const screenId = activeScreen ? activeScreen.id : '';
        if (screenId !== lastScreenId) {                     // 画面を移ったら、ボタンに戻す
            lastScreenId = screenId;
            expanded = false;
            if (screenId !== 'register-screen') returnScreenId = '';
        }

        if (!isPaused()) {
            expanded = false;
            returnScreenId = '';
            setDisplay(badge, 'none');
            setDisplay(closeBtn, 'none');
            return;
        }

        // 客用画面は、これまでどおり（客側の「ただいまレジ休止中です」は ui.js が出す）
        if (screenId === 'customer-screen' || isHiddenScreen()) {
            setDisplay(badge, 'none');
            setDisplay(closeBtn, 'none');
            return;
        }

        if (BLOCK_REGISTER_SCREEN && screenId === 'register-screen') {
            // レジ画面：全画面のスキャン画面のまま。× でホームへ移動できる
            setDisplay(badge, 'none');
            setDisplay(overlay, 'flex');
            setDisplay(closeBtn, 'block');
            return;
        }

        if (expanded) {
            setDisplay(overlay, 'flex');
            setDisplay(closeBtn, 'block');
            setDisplay(badge, 'none');
        } else {
            setDisplay(overlay, 'none');
            setDisplay(closeBtn, 'none');
            setDisplay(badge, 'inline-flex');
        }
    }

    // ---------- 操作 ----------
    function openScan() {
        try { if (typeof playSound === 'function') playSound('click'); } catch (e) { /* 無視 */ }
        const focusScan = () => {
            const input = $('pause-jan-input');
            if (input) { input.value = ''; try { input.focus(); } catch (e) { /* 無視 */ } }
        };
        if (BADGE_JUMPS_TO_REGISTER && typeof openRegister === 'function') {
            // レジ画面（#register）へ移動する。スキャン画面は updatePauseUI() が出す。
            const act = document.querySelector('.screen.active');
            returnScreenId = (act && act.id !== 'register-screen') ? act.id : '';
            // openRegister() の「いらっしゃいませ」の音声は、ここでは出さない
            const originalSpeak = window.speak;
            if (typeof originalSpeak === 'function') window.speak = function () {};
            try { openRegister(); } finally { if (typeof originalSpeak === 'function') window.speak = originalSpeak; }
            setTimeout(focusScan, 150);
            return;
        }
        expanded = true;
        sync();
        setTimeout(focusScan, 50);
    }

    function closeScan() {
        try { if (typeof playSound === 'function') playSound('click'); } catch (e) { /* 無視 */ }
        const input = $('pause-jan-input');
        if (input) input.value = '';
        const activeScreen = document.querySelector('.screen.active');
        if (BLOCK_REGISTER_SCREEN && activeScreen && activeScreen.id === 'register-screen') {
            // レジ画面の × は、右上のボタンを押す前にいた画面へ戻る（なければホーム画面）
            const back = (returnScreenId && returnScreenId !== 'register-screen' && $(returnScreenId)) ? returnScreenId : 'home-screen';
            returnScreenId = '';
            if (back === 'home-screen') { try { window.location.hash = ''; } catch (e) { /* 無視 */ } }   // goHome() と同じ
            if (typeof showScreen === 'function') showScreen(back);
        }
        expanded = false;
        sync();
    }

    // ---------- ui.js の updatePauseUI() をラップ ----------
    function hook() {
        if (typeof window.updatePauseUI !== 'function') { setTimeout(hook, 300); return; }
        if (window.updatePauseUI.__haruPauseBadge) return;
        const original = window.updatePauseUI;
        const wrapped = function () {
            const r = original.apply(this, arguments);
            try { sync(); } catch (e) { console.warn('[休止ボタン]', e); }
            return r;
        };
        wrapped.__haruPauseBadge = true;
        window.updatePauseUI = wrapped;
        sync();
    }

    window.haruPauseBadge = { sync, open: openScan, close: closeScan };
    const start = () => { hook(); setInterval(() => { try { sync(); } catch (e) { /* 無視 */ } }, 500); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
