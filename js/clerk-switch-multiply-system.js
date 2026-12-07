// ==========================================
// clerk-switch-multiply-system.js
// ------------------------------------------
// ① レジ画面の「担当: ○○」をタップすると、担当者を切り替えられる
//    （担当者バーコードを読み取って認証 → その人に切り替え）
// ② 「複数」ボタンを、レシートで選んだ商品に使えるようにする
//    （スキャン済みの商品でも、レシートの商品をタップ → 数字を入力 → 「複数」）
//
// register.js / index_min.html の既存の関数は編集せず、後から読み込んで
// 上書き・追加するフック方式。index_min.html の一番最後
// （ticket-machine-system.js の次）に読み込むこと。
// ==========================================
(function clerkSwitchAndMultiplySystem() {
    'use strict';
    if (window.__clerkSwitchMultiplyLoaded) return;
    window.__clerkSwitchMultiplyLoaded = true;

    const $ = id => document.getElementById(id);
    const sound = t => { try { if (typeof playSound === 'function') playSound(t); } catch (e) { /* 無視 */ } };
    const say = t => { try { if (typeof speak === 'function') speak(t); } catch (e) { /* 無視 */ } };

    /* ---------- 見た目：担当表示をボタンっぽくする ---------- */
    (function injectStyle() {
        if ($('clerk-switch-style')) return;
        const st = document.createElement('style');
        st.id = 'clerk-switch-style';
        st.textContent =
            '#active-clerk-display{cursor:pointer;user-select:none;-webkit-user-select:none;}' +
            '#active-clerk-display::after{content:" ▼";font-size:11px;color:#888;}' +
            '#active-clerk-display:active{background:#eee;}';
        document.head.appendChild(st);
    })();

    /* ---------- ① 担当者の切り替え ---------- */
    function showClerkName() {
        const el = $('active-clerk-display');
        if (el) el.innerText = '担当: ' + activeClerkName;
    }

    function switchClerkTo(clerk) {
        activeClerkName = clerk.name;
        try { localStorage.setItem('pos_active_clerk', clerk.name); } catch (e) { /* 無視 */ }
        showClerkName();
        // ログイン中の権限（店長／店員）も、切り替えた人に合わせる
        try {
            if (typeof login === 'function') {
                login(clerk.name, clerk.barcode, clerk.name === '店長' ? 'manager' : 'staff');
                if (typeof renderAuthUI === 'function') renderAuthUI();
            }
        } catch (e) { console.warn('担当切替時のログイン更新に失敗:', e); }
        try { if (typeof window.haruPosBackupNow === 'function') window.haruPosBackupNow(); } catch (e) { /* 無視 */ }
        say(clerk.name + ' さん に へんこう し まし た');
        try { if (typeof focusJanInput === 'function') focusJanInput(); } catch (e) { /* 無視 */ }
    }

    function requestClerkSwitch() {
        sound('click');
        if (window.haruStaffAuth && typeof window.haruStaffAuth.request === 'function') {
            window.haruStaffAuth.request({
                title: '担当者の変更',
                desc: '新しく担当になる人のバーコードをスキャンするか、入力してください。',
                speak: 'たんとうしゃ の へんこう',
                onSuccess: switchClerkTo,
                onCancel: function () { try { focusJanInput(); } catch (e) { /* 無視 */ } }
            });
        }
    }

    function bindClerkDisplay() {
        const el = $('active-clerk-display');
        if (!el) { setTimeout(bindClerkDisplay, 300); return; }
        if (el.dataset.clerkSwitchBound) return;
        el.dataset.clerkSwitchBound = '1';
        el.addEventListener('click', requestClerkSwitch);
    }
    bindClerkDisplay();

    /* ---------- ② 「複数」をレシートの選択商品に使う ---------- */
    window.applyMultiplyQuantity = function () {
        if (cart.length === 0) {
            playSound('error');
            showCustomConfirm("先に商品をカートに入れてください。", "さき に しょうひん を かーと に いれ て ください。", () => { focusJanInput(); }, true);
            return;
        }
        const input = getJanInput();
        const inputValue = input ? parseInt(input.value) : NaN;
        if (isNaN(inputValue) || inputValue <= 0) {
            playSound('error');
            showCustomConfirm("先に個数を入力してください。（変えたい商品はレシートでタップして選べます）", "さき に こすう を にゅうりょく し て ください。", () => { focusJanInput(); }, true);
            return;
        }

        // レシートで選んだ商品があればそれ、無ければこれまで通り「いちばん最後の商品」
        const target = (selectedCartIndex !== -1 && cart[selectedCartIndex])
            ? cart[selectedCartIndex]
            : cart[cart.length - 1];

        recordCartState();
        playSound('click');
        target.qty = inputValue;
        if (input) input.value = "";
        selectedCartIndex = -1;
        updateReceipt();
        speak(`すうりょう、 ${inputValue} こ に へんこう し まし た`);
        focusJanInput();
    };

    // ボタンの説明文も合わせて変える
    (function relabelMultiplyButton() {
        const btn = document.querySelector('.fixed-actions-container [onclick="applyMultiplyQuantity()"]');
        if (!btn) { setTimeout(relabelMultiplyButton, 300); return; }
        const small = btn.querySelector('small');
        if (small) small.textContent = '(商品選択→数値)';
    })();
})();
