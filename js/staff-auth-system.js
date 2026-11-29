// ==========================================
// staff-auth-system.js
// 店員認証：登録済みの担当者（担当者管理の clerks）のバーコードをスキャン／入力すると通る認証。
// 店長でなくても、登録されている担当者なら誰でも通る（店長認証より軽い、日常の操作用）。
//
//  ・セルフレジの「終了（🔒）」…self-checkout-system.js が window.haruStaffAuth.request() を呼ぶ
//  ・タッチパネルの店員確認（🔒／店員用で入る）…これまでの4桁の暗証番号の画面が出たら、
//    この店員認証の画面に置き換える。認証に成功したら、暗証番号が合っていたときと同じ続きの画面を開く。
//    ※touch-panel-order-system.js は難読化されていて直接は直せないため、フック方式（本体は触らない）
//
//  ・この画面の入力欄は、店長認証と同じく通常どおりキーボードが出る（keyboarddown.js の対象外）
// ==========================================
(function staffAuthSystem() {
    'use strict';
    if (window.haruStaffAuth) return;

    const MODAL_ID = 'haru-staff-auth-modal';
    const $ = id => document.getElementById(id);
    const sound = t => { try { if (typeof playSound === 'function') playSound(t); } catch (e) { /* 無視 */ } };
    const say = t => { try { if (typeof speak === 'function') speak(t); } catch (e) { /* 無視 */ } };

    let pending = null;   // { onSuccess, onCancel }

    function findClerk(code) {
        const list = (typeof clerks !== 'undefined' && Array.isArray(clerks)) ? clerks : [];
        return list.find(c => c && c.barcode && String(c.barcode) === code) || null;
    }

    function ensureModal() {
        let m = $(MODAL_ID);
        if (m) return m;
        m = document.createElement('div');
        m.id = MODAL_ID;
        m.className = 'modal-overlay';
        m.style.zIndex = '2147483100';
        m.innerHTML =
            '<div class="modal-box slide-up-modal medium">' +
            '<h3 class="modal-title navy" id="haru-staff-auth-title">店員認証</h3>' +
            '<p class="modal-desc" id="haru-staff-auth-desc">店員のバーコードをスキャンするか、入力してください。</p>' +
            '<input id="haru-staff-auth-input" placeholder="担当者バーコード" class="modal-input auth" autocomplete="off">' +
            '<div id="haru-staff-auth-error" class="error-msg">バーコードが一致しません</div>' +
            '<div class="modal-btn-group">' +
            '<button type="button" class="modal-btn cancel" id="haru-staff-auth-cancel">キャンセル</button> ' +
            '<button type="button" class="modal-btn primary" id="haru-staff-auth-ok">認証する</button>' +
            '</div></div>';
        document.body.appendChild(m);
        $('haru-staff-auth-cancel').addEventListener('click', cancel);
        $('haru-staff-auth-ok').addEventListener('click', verify);
        $('haru-staff-auth-input').addEventListener('keydown', e => {
            if (e.key === 'Enter') { e.preventDefault(); verify(); }
        });
        try { if (typeof applyAutoHalfWidth === 'function') applyAutoHalfWidth('haru-staff-auth-input'); } catch (e) { /* 無視 */ }
        return m;
    }

    // opts: { title, desc, speak, onSuccess(clerk), onCancel() }
    function request(opts) {
        opts = opts || {};
        const m = ensureModal();
        pending = { onSuccess: opts.onSuccess, onCancel: opts.onCancel };
        $('haru-staff-auth-title').textContent = opts.title || '店員認証';
        $('haru-staff-auth-desc').textContent = opts.desc || '店員のバーコードをスキャンするか、入力してください。';
        $('haru-staff-auth-error').style.display = 'none';
        const input = $('haru-staff-auth-input');
        input.value = '';
        m.style.display = 'flex';
        setTimeout(() => { try { input.focus(); } catch (e) { /* 無視 */ } }, 50);
        say(opts.speak || 'てんいん にんしょう');
    }

    function hide() {
        const m = $(MODAL_ID);
        if (m) m.style.display = 'none';
    }

    function verify() {
        const input = $('haru-staff-auth-input');
        if (!input) return;
        const code = input.value.trim();
        if (!code) { sound('error'); return; }
        const clerk = findClerk(code);
        if (!clerk) {
            sound('error');
            $('haru-staff-auth-error').style.display = 'block';
            say('にんしょう しっぱい し まし た');
            input.value = '';
            input.focus();
            return;
        }
        sound('success');
        const cb = pending; pending = null;
        hide();
        if (cb && typeof cb.onSuccess === 'function') cb.onSuccess(clerk);
    }

    function cancel() {
        sound('click');
        const cb = pending; pending = null;
        hide();
        if (cb && typeof cb.onCancel === 'function') cb.onCancel();
    }

    window.haruStaffAuth = { request, isOpen: () => { const m = $(MODAL_ID); return !!m && m.style.display === 'flex'; } };

    // ---------- タッチパネルの「暗証番号」画面を、店員認証に置き換える ----------
    // 元の処理：暗証番号が合ったら close〜() して open〜() を呼ぶ。→ 同じことを、認証成功のときに行う。
    const TP_MODALS = [
        { rootId: 'tp-kiosk-pin-root',  close: 'closeTouchPanelKioskPinModal',      open: 'openTouchPanelKioskActionChoice', title: '🔒 店員認証', desc: 'メニュー変更・注文の削除をするには、店員のバーコードをスキャンしてください。' },
        { rootId: 'tp-staff-pin-root',  close: 'closeTouchPanelStaffEntryPinModal', open: 'openTouchPanelStaffActionSheet',  title: '🔒 店員認証', desc: '店員用で入るには、店員のバーコードをスキャンしてください。' }
    ];
    const tpActive = {};

    function call(name) { try { if (typeof window[name] === 'function') return window[name](); } catch (e) { console.warn('[店員認証] ' + name + ' に失敗:', e); } }

    function wrapTpClose(def) {
        const f = window[def.close];
        if (typeof f !== 'function' || f.__haruStaffAuthWrapped) return;
        const wrapped = function () {
            tpActive[def.rootId] = false;
            if (pending && pending.__tp === def.rootId) { pending = null; hide(); }
            return f.apply(this, arguments);
        };
        wrapped.__haruStaffAuthWrapped = true;
        window[def.close] = wrapped;
    }

    function checkTouchPanel() {
        TP_MODALS.forEach(def => {
            wrapTpClose(def);
            const root = $(def.rootId);
            if (!root) { tpActive[def.rootId] = false; return; }
            if (tpActive[def.rootId]) return;
            tpActive[def.rootId] = true;
            // 暗証番号の画面は隠したままにする（認証の続きの処理は、元の関数をそのまま使う）
            root.style.setProperty('display', 'none', 'important');
            request({
                title: def.title, desc: def.desc, speak: 'てんいん にんしょう',
                onSuccess: () => { call(def.close); call(def.open); },
                onCancel: () => { call(def.close); }
            });
            if (pending) pending.__tp = def.rootId;
        });
    }

    function startTouchPanelHook() {
        checkTouchPanel();
        try { new MutationObserver(checkTouchPanel).observe(document.body, { childList: true }); } catch (e) { /* 無視 */ }
        setInterval(checkTouchPanel, 700);   // 取りこぼし防止
    }
    if (document.body) startTouchPanelHook(); else document.addEventListener('DOMContentLoaded', startTouchPanelHook);
})();
