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
        blockEnterBriefly();
        refocusJanInputLater();
    }

    // バーコードを読み取ったあとの「Enter」（スキャナーが末尾に付ける・押して離す等）が、
    // 認証画面が閉じた直後にレジの入力欄へ届くと、空のまま会計扱いになり
    // 「商品が選択されていないか、金額が0円以下です」が出てしまう。
    // 認証直後の少しの間だけEnterを無視し、入力欄へのフォーカスも少し遅らせる。
    let blockEnterUntil = 0;
    function blockEnterBriefly() { blockEnterUntil = Date.now() + 800; }
    ['keydown', 'keypress', 'keyup'].forEach(function (type) {
        document.addEventListener(type, function (e) {
            if (e.key === 'Enter' && Date.now() < blockEnterUntil) {
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        }, true);
    });
    // 【本当の原因】店員認証の入力欄でEnterを押すと、認証が通って画面が閉じた「そのEnter」が、
    // そのまま上（document）へ伝わり、register.js の「Enter＝会計を開く」ショートカットに届く。
    // その時点では認証画面がもう閉じているため「モーダル表示中は無視」の判定をすり抜けて、
    // 会計が勝手に始まっていた（2回目のEnterが入ったように見える）。
    // 認証画面の入力欄で押したEnterは、そこで止めて上へ伝えない。
    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        const t = e.target;
        if (!t || t.id !== 'haru-staff-auth-input') return;
        // 入力欄自身の処理（認証）のあとに実行されるよう、入力欄に1回だけ付ける
        t.addEventListener('keydown', function (ev) { ev.stopPropagation(); }, { once: true });
    }, true);

    function refocusJanInputLater() {
        setTimeout(function () { try { focusJanInput(); } catch (e) { /* 無視 */ } }, 600);
    }

    function requestClerkSwitch() {
        sound('click');
        if (window.haruStaffAuth && typeof window.haruStaffAuth.request === 'function') {
            window.haruStaffAuth.request({
                title: '担当者の変更',
                desc: '新しく担当になる人のバーコードをスキャンするか、入力してください。',
                speak: 'たんとうしゃ の へんこう',
                onSuccess: switchClerkTo,
                onCancel: function () { blockEnterBriefly(); refocusJanInputLater(); }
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
