// ==========================================
// ticket-machine-system.js
// 券売機：お客様が商品を選んで注文し、番号を受け取る（お支払いはレジ）
//
//  ・データ管理の「🎫 券売機」→「券売機を始める」で、この端末が券売機の画面になる
//  ・お客様に画面を出す前に、店長ロックをかける
//  ・戻るときは、左下の 🔒 → 店長認証
//  ・注文はセルフレジと同じ通信でレジへ送る。レジで4桁の番号を打つと読み込める
//    （番号の発行は self-checkout-call-number-register-assign-system.js）
//  ・ページを開き直しても、券売機のまま（店長ロックもかけ直す）
//  ・全画面は ESC を長押ししないと解除されない（Keyboard Lock API：Chrome / Edge）
//  ・全画面が解除されたら「画面にタッチしてください」を出し、タッチで全画面に戻す
// ==========================================
(function ticketMachine() {
    'use strict';
    if (window.__ticketMachineInstalled) return;
    window.__ticketMachineInstalled = true;

    const MODE_KEY = 'pos_sync_ticket_mode';   // この端末だけの設定
    const EXIT_TARGET = 'ticket-machine-exit';
    const IDLE_MS = 90 * 1000;                 // 操作がないとき、最初の画面に戻すまで
    const DONE_MS = 20 * 1000;
    const FS_GRACE_MS = 1500;                  // 全画面にした直後は「解除された」と見なさない時間
    const MY_ID = 'tm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const STEPS = ['商品を選ぶ', '内容の確認', '番号の受け取り'];

    let items = [], genre = 'すべて', view = 'menu', lastTouch = Date.now(), doneTimer = null, lastOrder = null;
    let fsAskedAt = 0, fsDenied = false;
    let cartOpen = false;   // スマホ縦：下のカート（ご注文内容）を広げているか

    const $ = id => document.getElementById(id);
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const yen = n => '¥' + (Number(n) || 0).toLocaleString();
    const sound = t => { try { if (typeof playSound === 'function') playSound(t); } catch (e) { /* 無視 */ } };
    const say = t => { try { if (typeof speak === 'function') speak(t); } catch (e) { /* 無視 */ } };
    const isOn = () => { try { return localStorage.getItem(MODE_KEY) === '1'; } catch (e) { return false; } };
    const count = () => items.reduce((a, i) => a + i.qty, 0);
    const sum = () => items.reduce((a, i) => a + i.qty * i.price, 0);

    function lockNow() {
        try { if (typeof lockManagerSilently === 'function') lockManagerSilently(); } catch (e) { console.warn('[券売機] 店長ロックに失敗:', e); }
    }

    // ---------- 全画面まわり ----------
    const inFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
    const fsSupported = () => { const d = document.documentElement; return !!(d.requestFullscreen || d.webkitRequestFullscreen); };

    // ESC を「長押ししたときだけ」全画面が解除される状態にする（全画面中のみ有効）
    function lockEsc() {
        try { if (navigator.keyboard && navigator.keyboard.lock) { const p = navigator.keyboard.lock(['Escape']); if (p && p.catch) p.catch(() => {}); } } catch (e) { /* 無視 */ }
    }
    function unlockEsc() {
        try { if (navigator.keyboard && navigator.keyboard.unlock) navigator.keyboard.unlock(); } catch (e) { /* 無視 */ }
    }

    // userInitiated = true：「画面にタッチしてください」のタッチから呼ばれたとき
    function fullscreen(userInitiated) {
        fsAskedAt = Date.now();
        try {
            if (inFs()) { lockEsc(); return; }
            const d = document.documentElement;
            const fn = d.requestFullscreen || d.webkitRequestFullscreen;
            if (!fn) return;
            const p = fn.call(d);
            if (p && p.then) {
                p.then(() => { fsDenied = false; lockEsc(); hideTouchGuide(); },
                    () => { if (userInitiated) { fsDenied = true; hideTouchGuide(); } });
            } else if (userInitiated) {
                setTimeout(() => { if (!inFs()) { fsDenied = true; hideTouchGuide(); } }, 1200);
            }
        } catch (e) { if (userInitiated) { fsDenied = true; hideTouchGuide(); } }
    }

    function showTouchGuide() {
        if (!isOn() || !fsSupported()) return;
        ensureStyle();
        let g = $('tm-touch-guide');
        if (!g) {
            g = document.createElement('div');
            g.id = 'tm-touch-guide';
            g.setAttribute('role', 'button');
            g.tabIndex = -1;
            g.innerHTML = '<div class="ring"></div><div class="t">画面にタッチしてください</div><div class="s">タッチすると、全画面表示に戻ります</div>';
            g.addEventListener('click', () => { sound('click'); fullscreen(true); });
            document.body.appendChild(g);
        }
        g.style.display = 'flex';
    }
    function hideTouchGuide() {
        const g = $('tm-touch-guide');
        if (g) g.style.display = 'none';
    }

    function onFsChange() {
        if (!isOn()) return;
        if (inFs()) { fsDenied = false; lockEsc(); hideTouchGuide(); }
        else { fsDenied = false; showTouchGuide(); }   // ESC長押しなどで解除された
    }
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);

    // ---------- 見た目（ビジネス風：紺・白・グレー） ----------
    function ensureStyle() {
        if ($('tm-style')) return;
        const st = document.createElement('style');
        st.id = 'tm-style';
        st.textContent = `
        body.tm-on #staff-login-modal, body.tm-on #pos-utility-drawer, body.tm-on #manual-pdf-prompt { display:none !important; }
        body.tm-on #manager-auth-modal { z-index:2147483000 !important; }

        /* 色は変数でまとめ、夜間モード（html.pos-night-mode）のときは暗い配色に切り替える */
        #ticket-machine-root { --tm-bg:#eef1f5; --tm-panel:#ffffff; --tm-foot:#f7f9fb; --tm-numbox:#f4f7fb; --tm-line:#d3d9e1; --tm-line2:#e6eaf0; --tm-ctl:#b8c2d0; --tm-ink:#1f2a37; --tm-muted:#5b6778; --tm-head:#12263f; --tm-on:#12263f; --tm-price:#12263f; --tm-btn:#1d5fa8; --tm-btn-d:#174f8e; --tm-hover:#e8eef7; --tm-img:#e6eaf0; }
        html.pos-night-mode #ticket-machine-root { --tm-bg:#0f1722; --tm-panel:#172233; --tm-foot:#121c2b; --tm-numbox:#121c2b; --tm-line:#2b3a50; --tm-line2:#233145; --tm-ctl:#3a4b63; --tm-ink:#e8edf4; --tm-muted:#9aa8bb; --tm-head:#0a1320; --tm-on:#2f78c4; --tm-price:#8fc1f2; --tm-btn:#2f78c4; --tm-btn-d:#2766a8; --tm-hover:#1f2e44; --tm-img:#223149; }

        #ticket-machine-root, #tm-touch-guide { font-family:"Noto Sans JP","Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic UI","Meiryo",sans-serif; }
        #ticket-machine-root { position:fixed; inset:0; z-index:1900; display:none; flex-direction:column; background:var(--tm-bg); color:var(--tm-ink); }
        #ticket-machine-root * { box-sizing:border-box; }
        #ticket-machine-root { -webkit-text-size-adjust:100%; text-size-adjust:100%; }
        #ticket-machine-root .tm-grid, #ticket-machine-root .tm-lines, #ticket-machine-root .tm-center, #ticket-machine-root .tm-tabs { overscroll-behavior:contain; }
        #ticket-machine-root button { font-family:inherit; touch-action:manipulation; -webkit-tap-highlight-color:transparent; }
        #ticket-machine-root button:focus-visible { outline:3px solid #7fb3ea; outline-offset:2px; }

        #ticket-machine-root .tm-top { flex:0 0 auto; display:flex; align-items:center; justify-content:space-between; gap:16px; height:64px; padding:0 24px; background:var(--tm-head); color:#fff; }
        #ticket-machine-root .tm-title { font-size:22px; font-weight:700; letter-spacing:.08em; color:#fff; }
        #ticket-machine-root .tm-steps { display:flex; gap:28px; margin:0; padding:0; list-style:none; height:100%; }
        #ticket-machine-root .tm-steps li { display:flex; align-items:center; gap:8px; height:100%; font-size:15px; font-weight:500; color:rgba(255,255,255,.55); border-bottom:3px solid transparent; }
        #ticket-machine-root .tm-steps li b { display:inline-flex; align-items:center; justify-content:center; width:24px; height:24px; border-radius:50%; border:1px solid currentColor; font-size:13px; font-weight:700; }
        #ticket-machine-root .tm-steps li.cur { color:#fff; font-weight:700; border-bottom-color:#7fb3ea; }
        #ticket-machine-root .tm-steps li.cur b { background:#fff; color:#12263f; border-color:#fff; }

        #ticket-machine-root .tm-body { flex:1; min-height:0; display:flex; gap:16px; padding:16px 16px 68px; }
        #ticket-machine-root .tm-left { flex:2; min-width:0; display:flex; flex-direction:column; gap:12px; }
        #ticket-machine-root .tm-tabs { display:flex; gap:8px; overflow-x:auto; flex:0 0 auto; padding-bottom:2px; }
        #ticket-machine-root .tm-tabs button { flex:0 0 auto; min-height:48px; border:1px solid var(--tm-ctl) !important; border-radius:4px; padding:0 22px; font-size:16px; font-weight:600; background:var(--tm-panel) !important; color:var(--tm-ink) !important; cursor:pointer; }
        #ticket-machine-root .tm-tabs button.on { background:var(--tm-on) !important; border-color:var(--tm-on) !important; color:#fff !important; }

        /* 商品タイル：高さを中身に合わせて自動で伸ばし、文字が枠の外へはみ出して重ならないようにする */
        #ticket-machine-root .tm-grid { flex:1; min-height:0; overflow-y:auto; display:grid; grid-template-columns:repeat(auto-fill,minmax(176px,1fr)); grid-auto-rows:max-content !important; align-content:start; align-items:stretch; gap:12px; }
        html body #ticket-machine-root .tm-grid .tm-item { display:flex; flex-direction:column; align-items:stretch; justify-content:flex-start; text-align:left; padding:0; margin:0; width:auto; height:auto !important; min-height:112px !important; max-height:none !important; overflow:hidden; border:1px solid var(--tm-line) !important; border-radius:6px; background:var(--tm-panel) !important; color:var(--tm-ink) !important; cursor:pointer; }
        html body #ticket-machine-root .tm-grid .tm-item:active { background:var(--tm-hover) !important; border-color:var(--tm-btn) !important; }
        #ticket-machine-root .tm-item img { display:block; width:100%; height:auto; aspect-ratio:4/3; object-fit:cover; background:var(--tm-img); }
        #ticket-machine-root .tm-item .ib { flex:1 1 auto; display:flex; flex-direction:column; justify-content:space-between; gap:8px; width:100%; padding:10px 12px 12px; }
        #ticket-machine-root .tm-item .nm { font-size:16px; font-weight:600; line-height:1.4; color:var(--tm-ink); overflow-wrap:anywhere; word-break:normal; line-break:strict; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:4; overflow:hidden; }
        #ticket-machine-root .tm-item .pr { flex:0 0 auto; font-size:19px; font-weight:700; line-height:1.3; color:var(--tm-price); font-variant-numeric:tabular-nums; }
        #ticket-machine-root .tm-empty { grid-column:1/-1; padding:48px 0; text-align:center; color:var(--tm-muted); }

        #ticket-machine-root .tm-cart { flex:1; min-width:280px; max-width:420px; display:flex; flex-direction:column; background:var(--tm-panel); color:var(--tm-ink); border:1px solid var(--tm-line); border-radius:6px; overflow:hidden; }
        #ticket-machine-root .tm-cart-h { flex:0 0 auto; display:flex; align-items:center; justify-content:space-between; gap:8px; padding:14px 16px; font-size:17px; font-weight:700; color:var(--tm-ink); border-bottom:1px solid var(--tm-line); }
        #ticket-machine-root .tm-hd-r { display:none; align-items:center; gap:10px; }
        #ticket-machine-root .tm-badge { min-width:26px; height:26px; padding:0 8px; border-radius:13px; background:var(--tm-btn); color:#fff; font-size:14px; font-weight:700; line-height:26px; text-align:center; font-variant-numeric:tabular-nums; }
        #ticket-machine-root .tm-chev { font-style:normal; font-size:14px; color:var(--tm-muted); transition:transform .2s; }
        #ticket-machine-root .tm-cart.open .tm-chev { transform:rotate(180deg); }
        #ticket-machine-root .tm-lines { flex:1; min-height:60px; overflow-y:auto; padding:0 16px; }
        #ticket-machine-root .tm-line { display:flex; align-items:center; gap:8px; padding:12px 0; border-bottom:1px solid var(--tm-line2); font-weight:600; color:var(--tm-ink); }
        #ticket-machine-root .tm-line:last-child { border-bottom:none; }
        #ticket-machine-root .tm-line .n { flex:1; min-width:0; overflow-wrap:anywhere; line-height:1.4; }
        #ticket-machine-root .tm-line small { color:var(--tm-muted); font-weight:500; font-size:14px; font-variant-numeric:tabular-nums; }
        #ticket-machine-root .tm-line .p { font-weight:700; font-variant-numeric:tabular-nums; }
        #ticket-machine-root .tm-line > span { min-width:28px; text-align:center; font-weight:700; font-variant-numeric:tabular-nums; }
        #ticket-machine-root .tm-line button { flex:0 0 auto; width:42px; height:42px; border-radius:4px; border:1px solid var(--tm-ctl) !important; background:var(--tm-panel) !important; color:var(--tm-ink) !important; font-size:20px; font-weight:700; cursor:pointer; }
        #ticket-machine-root .tm-line button:active { background:var(--tm-hover) !important; }
        #ticket-machine-root .tm-hint { padding:28px 0; text-align:center; color:var(--tm-muted); }

        #ticket-machine-root .tm-foot { flex:0 0 auto; display:flex; flex-direction:column; gap:10px; padding:14px 16px 16px; border-top:1px solid var(--tm-line); background:var(--tm-foot); }
        #ticket-machine-root .tm-total { display:flex; justify-content:space-between; align-items:baseline; }
        #ticket-machine-root .tm-total .c { font-size:16px; font-weight:600; color:var(--tm-muted); }
        #ticket-machine-root .tm-total .s { font-size:32px; font-weight:800; color:var(--tm-price); font-variant-numeric:tabular-nums; }

        #ticket-machine-root .tm-btn { min-height:60px; border:none; border-radius:6px; padding:0 20px; font-size:19px; font-weight:700; letter-spacing:.04em; cursor:pointer; color:#fff !important; background:var(--tm-btn) !important; }
        #ticket-machine-root .tm-btn:active { background:var(--tm-btn-d) !important; }
        #ticket-machine-root .tm-btn.gray { min-height:48px; font-size:16px; font-weight:600; background:var(--tm-panel) !important; color:var(--tm-ink) !important; border:1px solid var(--tm-ctl); }
        #ticket-machine-root .tm-btn.gray:active { background:var(--tm-hover) !important; }
        #ticket-machine-root .tm-btn:disabled { opacity:.4; cursor:not-allowed; }

        #ticket-machine-root .tm-center { flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; padding:16px 16px 68px; overflow-y:auto; }
        #ticket-machine-root .tm-panel { width:min(560px,100%); display:flex; flex-direction:column; gap:16px; background:var(--tm-panel); color:var(--tm-ink); border:1px solid var(--tm-line); border-radius:8px; padding:28px 32px; }
        #ticket-machine-root .tm-panel h2 { margin:0; font-size:24px; font-weight:700; color:var(--tm-ink); }
        #ticket-machine-root .tm-panel .sub { margin:0; font-size:16px; font-weight:500; color:var(--tm-muted); }
        #ticket-machine-root .tm-panel .tm-total { padding-top:12px; border-top:2px solid var(--tm-price); }
        #ticket-machine-root .tm-numbox { align-self:stretch; text-align:center; padding:14px 16px; background:var(--tm-numbox); border:1px solid var(--tm-line); border-radius:6px; }
        #ticket-machine-root .tm-num { font-size:min(22vw,132px); font-weight:800; line-height:1.1; letter-spacing:.08em; color:var(--tm-price); font-variant-numeric:tabular-nums; }
        #ticket-machine-root .tm-guide { font-size:22px; font-weight:700; text-align:center; line-height:1.5; }
        #ticket-machine-root .tm-msg { color:#d9453b; font-weight:700; min-height:20px; text-align:center; }

        #ticket-machine-root .tm-lock { position:absolute; left:12px; bottom:12px; width:44px; height:44px; border-radius:50%; border:none; background:rgba(128,140,160,.2) !important; color:inherit; font-size:18px; cursor:pointer; }

        #tm-touch-guide { position:fixed; inset:0; z-index:2147482000; display:none; flex-direction:column; align-items:center; justify-content:center; gap:14px; padding:24px; text-align:center; background:rgba(18,38,63,.95); color:#fff; cursor:pointer; }
        #tm-touch-guide .ring { width:76px; height:76px; border-radius:50%; border:3px solid rgba(255,255,255,.75); animation:tm-pulse 1.8s ease-out infinite; }
        #tm-touch-guide .t { font-size:min(8vw,46px); font-weight:800; letter-spacing:.06em; }
        #tm-touch-guide .s { font-size:min(4vw,20px); font-weight:500; opacity:.8; }
        @keyframes tm-pulse { 0% { transform:scale(.7); opacity:1; } 100% { transform:scale(1.35); opacity:0; } }
        @media (prefers-reduced-motion: reduce) { #tm-touch-guide .ring { animation:none; } }

        /* ===== スマホ対応 =====
           A: 幅700px以下（スマホ縦）／高さ520px以下（スマホ横）：ヘッダー・文字・ボタンを小さめに、🔒を右上へ
           B: スマホ縦：商品を広く見せ、ご注文内容は下に固定（タップで広げる）
           C: スマホ横：左に商品・右にご注文内容（高さが低いので全体を詰める） */
        @media (max-width:700px), (max-height:520px) {
            #ticket-machine-root .tm-top { height:52px; padding:0 64px 0 14px; gap:10px; }
            #ticket-machine-root .tm-title { font-size:17px; letter-spacing:.04em; white-space:nowrap; }
            #ticket-machine-root .tm-steps { gap:10px; justify-content:flex-end; }
            #ticket-machine-root .tm-steps li { font-size:13px; gap:6px; white-space:nowrap; }
            #ticket-machine-root .tm-steps li b { width:22px; height:22px; font-size:12px; }
            #ticket-machine-root .tm-steps li:not(.cur) span { display:none; }
            /* 🔒は下から右上へ（画面の下を商品・ボタンに使うため） */
            #ticket-machine-root .tm-lock { left:auto; right:10px; top:4px; bottom:auto; width:44px; height:44px; color:#fff; }

            #ticket-machine-root .tm-body { padding:10px; gap:10px; }
            #ticket-machine-root .tm-tabs { scrollbar-width:none; }
            #ticket-machine-root .tm-tabs::-webkit-scrollbar { display:none; }
            #ticket-machine-root .tm-tabs button { min-height:44px; padding:0 16px; font-size:15px; }
            #ticket-machine-root .tm-grid { grid-template-columns:repeat(auto-fill,minmax(140px,1fr)); gap:10px; }
            html body #ticket-machine-root .tm-grid .tm-item { min-height:96px !important; }
            #ticket-machine-root .tm-item img { aspect-ratio:3/2; }
            #ticket-machine-root .tm-item .ib { padding:8px 10px 10px; gap:6px; }
            #ticket-machine-root .tm-item .nm { font-size:14px; -webkit-line-clamp:3; }
            #ticket-machine-root .tm-item .pr { font-size:17px; }

            #ticket-machine-root .tm-cart-h { padding:10px 14px; font-size:16px; }
            #ticket-machine-root .tm-lines { padding:0 14px; }
            #ticket-machine-root .tm-line button { width:40px; height:40px; }
            #ticket-machine-root .tm-foot { padding:10px 14px 12px; gap:8px; }
            #ticket-machine-root .tm-total .c { font-size:15px; }
            #ticket-machine-root .tm-total .s { font-size:28px; }
            #ticket-machine-root .tm-btn { min-height:52px; font-size:17px; }
            #ticket-machine-root .tm-btn.gray { min-height:44px; font-size:15px; }

            /* 確認・番号の画面：内容が長くても上が切れないようにし、ボタンが隠れないよう明細だけをスクロールさせる */
            #ticket-machine-root .tm-center { padding:12px; justify-content:flex-start; }
            #ticket-machine-root .tm-panel { margin:auto 0; padding:18px 16px; gap:12px; }
            #ticket-machine-root .tm-panel h2 { font-size:20px; }
            #ticket-machine-root .tm-panel .sub { font-size:14px; }
            #ticket-machine-root .tm-guide { font-size:18px; }
            #ticket-machine-root .tm-clines { min-height:72px; max-height:calc(100vh - 430px); max-height:calc(100dvh - 430px); overflow-y:auto; overscroll-behavior:contain; }
        }

        @media (max-width:700px) and (min-height:521px) {
            #ticket-machine-root .tm-body { flex-direction:column; padding:10px 10px 0; gap:0; }
            #ticket-machine-root .tm-left { flex:1 1 0; min-height:0; gap:10px; padding-bottom:10px; }
            #ticket-machine-root .tm-cart { flex:0 0 auto; min-width:0; max-width:none; max-height:none; margin:0 -10px; border-left:none; border-right:none; border-bottom:none; border-radius:14px 14px 0 0; box-shadow:0 -4px 14px rgba(0,0,0,.14); }
            #ticket-machine-root .tm-cart-h { min-height:48px; cursor:pointer; -webkit-user-select:none; user-select:none; }
            #ticket-machine-root .tm-cart:not(.open) .tm-cart-h { border-bottom:none; }
            #ticket-machine-root .tm-hd-r { display:inline-flex; }
            #ticket-machine-root .tm-lines { display:none; flex:0 0 auto; max-height:30vh; max-height:30dvh; }
            #ticket-machine-root .tm-cart.open .tm-lines { display:block; }
            #ticket-machine-root .tm-foot { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px; padding-bottom:calc(12px + env(safe-area-inset-bottom, 0px)); }
            #ticket-machine-root .tm-foot .tm-total { grid-column:1/-1; }
            #ticket-machine-root .tm-foot .tm-btn { padding:0 8px; letter-spacing:0; line-height:1.25; }
            #ticket-machine-root .tm-foot .tm-btn.gray { padding:0 12px; font-size:13px; }
        }

        @media (max-height:520px) {
            #ticket-machine-root .tm-top { height:44px; }
            #ticket-machine-root .tm-lock { top:0; }
            #ticket-machine-root .tm-cart { flex:0 0 36%; min-width:220px; max-width:320px; }
            #ticket-machine-root .tm-cart-h { padding:6px 12px; font-size:15px; }
            #ticket-machine-root .tm-foot { padding:8px 12px 10px; gap:6px; }
            #ticket-machine-root .tm-total .s { font-size:22px; }
            #ticket-machine-root .tm-btn { min-height:44px; font-size:16px; }
            #ticket-machine-root .tm-btn.gray { min-height:38px; font-size:14px; }
            #ticket-machine-root .tm-panel { padding:12px 16px; gap:8px; }
            #ticket-machine-root .tm-panel h2 { font-size:17px; }
            #ticket-machine-root .tm-numbox { padding:6px 12px; }
            #ticket-machine-root .tm-num { font-size:min(22vh,88px); }
            #ticket-machine-root .tm-guide { font-size:16px; }
            #ticket-machine-root .tm-clines { max-height:calc(100vh - 280px); max-height:calc(100dvh - 280px); }
        }
        `;
        document.head.appendChild(st);
    }

    function productImages() {
        try { return window.haruProductButtonLayout.exportForBackup().images || {}; } catch (e) { return {}; }
    }
    const imageKey = p => encodeURIComponent(String(p.jan || p.id || p.name || '')).replace(/\./g, '%2E').replace(/\*/g, '%2A');

    function usableProducts() {
        const list = (typeof products !== 'undefined' && Array.isArray(products)) ? products : [];
        return list.filter(p => p && p.name && p.genre !== '値引き/その他' && !(Number(p.price) < 0));
    }

    function root() {
        ensureStyle();
        let r = $('ticket-machine-root');
        if (r) return r;
        r = document.createElement('div');
        r.id = 'ticket-machine-root';
        r.innerHTML = '<div class="tm-top"><div class="tm-title">ご注文受付</div><ol class="tm-steps" id="tm-steps"></ol></div>' +
            '<div id="tm-view" style="flex:1;min-height:0;display:flex;flex-direction:column"></div>' +
            '<button type="button" class="tm-lock" title="戻る（店長認証）">🔒</button>';
        document.body.appendChild(r);
        r.querySelector('.tm-lock').addEventListener('click', requestExit);
        const touched = () => { lastTouch = Date.now(); fullscreen(); };
        r.addEventListener('pointerdown', touched, true);
        r.addEventListener('pointerup', touched, true);
        return r;
    }

    function renderSteps() {
        const el = $('tm-steps');
        if (!el) return;
        const cur = view === 'confirm' ? 2 : view === 'done' ? 3 : 1;
        el.innerHTML = STEPS.map((s, i) => `<li class="${i + 1 === cur ? 'cur' : ''}"><b>${i + 1}</b><span>${s}</span></li>`).join('');
    }

    function render() {
        const host = $('tm-view');
        if (!host) return;
        renderSteps();
        if (view === 'confirm') return renderConfirm(host);
        if (view === 'done') return renderDone(host);
        host.innerHTML = '<div class="tm-body"><div class="tm-left"><div class="tm-tabs"></div><div class="tm-grid"></div></div>' +
            '<div class="tm-cart' + (cartOpen ? ' open' : '') + '"><div class="tm-cart-h" id="tm-cart-h" role="button" aria-expanded="' + cartOpen + '"><span>ご注文内容</span><span class="tm-hd-r"><b class="tm-badge"></b><i class="tm-chev">▲</i></span></div><div class="tm-lines"></div>' +
            '<div class="tm-foot"><div class="tm-total"><span class="c"></span><span class="s"></span></div>' +
            '<button type="button" class="tm-btn" id="tm-next">注文内容の確認へ進む</button>' +
            '<button type="button" class="tm-btn gray" id="tm-clear">最初からやり直す</button></div></div></div>';
        $('tm-next').addEventListener('click', () => { sound('click'); view = 'confirm'; render(); say('ごちゅうもん ないよう を ごかくにん ください'); });
        $('tm-clear').addEventListener('click', () => { sound('click'); items = []; renderCart(); });
        // スマホ縦：ご注文内容の見出しをタップすると、下のカートが広がる／たたまれる
        $('tm-cart-h').addEventListener('click', () => {
            if (!window.matchMedia('(max-width:700px) and (min-height:521px)').matches) return;
            sound('click'); cartOpen = !cartOpen;
            const c = root().querySelector('.tm-cart'); if (c) c.classList.toggle('open', cartOpen);
            $('tm-cart-h').setAttribute('aria-expanded', String(cartOpen));
        });
        renderMenu();
        renderCart();
    }

    function renderMenu() {
        const r = root(), tabs = r.querySelector('.tm-tabs'), grid = r.querySelector('.tm-grid');
        if (!tabs || !grid) return;
        const list = usableProducts();
        const gOf = p => p.genre || 'その他商品';
        const genres = ['すべて'].concat(Array.from(new Set(list.map(gOf))));
        if (!genres.includes(genre)) genre = 'すべて';
        tabs.innerHTML = '';
        genres.forEach(g => {
            const b = document.createElement('button');
            b.type = 'button'; b.textContent = g; if (g === genre) b.className = 'on';
            b.addEventListener('click', () => { sound('click'); genre = g; renderMenu(); });
            tabs.appendChild(b);
        });
        const images = productImages();
        const shown = list.filter(p => genre === 'すべて' || gOf(p) === genre);
        grid.innerHTML = shown.length ? '' : '<div class="tm-empty">商品がありません</div>';
        grid.dataset.count = String(list.length);
        shown.forEach(p => {
            const b = document.createElement('button');
            b.type = 'button'; b.className = 'tm-item'; b.title = p.name;
            const img = images[imageKey(p)];
            b.innerHTML = (img ? `<img alt="" src="${esc(img)}">` : '') + `<div class="ib"><div class="nm">${esc(p.name)}</div><div class="pr">${yen(p.price)}</div></div>`;
            b.addEventListener('click', () => add(p));
            grid.appendChild(b);
        });
    }

    function add(p) {
        const price = Number(p.price) || 0, jan = String(p.jan || '');
        const ex = items.find(i => i.jan === jan && i.name === p.name && i.price === price);
        if (ex) ex.qty += 1;
        else items.push({ jan, name: p.name, price, qty: 1, taxRate: (p.taxRate === undefined || p.taxRate === null) ? 10 : p.taxRate,
            genre: p.genre || 'その他商品', ageCheck: !!p.ageCheck, fraudCheck: !!p.fraudCheck });
        sound('beep');
        renderCart();
    }

    function renderCart() {
        const r = root(), box = r.querySelector('.tm-lines');
        if (!box) return;
        box.innerHTML = items.length ? '' : '<div class="tm-hint">商品を選んでください</div>';
        items.forEach((it, i) => {
            const row = document.createElement('div');
            row.className = 'tm-line';
            row.innerHTML = `<div class="n">${esc(it.name)}<br><small>${yen(it.price * it.qty)}</small></div><button type="button" aria-label="減らす">−</button><span>${it.qty}</span><button type="button" aria-label="増やす">＋</button>`;
            const bs = row.querySelectorAll('button');
            bs[0].addEventListener('click', () => { sound('click'); it.qty -= 1; if (it.qty <= 0) items.splice(i, 1); renderCart(); });
            bs[1].addEventListener('click', () => { sound('click'); it.qty += 1; renderCart(); });
            box.appendChild(row);
        });
        r.querySelector('.tm-total .c').textContent = '合計 ' + count() + '点';
        r.querySelector('.tm-total .s').textContent = yen(sum());
        const bd = r.querySelector('.tm-badge');
        if (bd) { bd.textContent = String(count()); bd.style.display = items.length ? '' : 'none'; }
        $('tm-next').disabled = !items.length;
    }

    function renderConfirm(host) {
        host.innerHTML = '<div class="tm-center"><div class="tm-panel"><h2>ご注文内容の確認</h2><p class="sub">この内容でよろしければ「注文する」を押してください。</p><div class="tm-clines">' +
            items.map(i => `<div class="tm-line"><div class="n">${esc(i.name)} × ${i.qty}</div><div class="p">${yen(i.price * i.qty)}</div></div>`).join('') +
            `</div><div class="tm-total"><span class="c">合計 ${count()}点</span><span class="s">${yen(sum())}</span></div><div class="tm-msg" id="tm-msg"></div>` +
            '<button type="button" class="tm-btn" id="tm-send">注文する（番号を発行）</button>' +
            '<button type="button" class="tm-btn gray" id="tm-back">戻る</button></div></div>';
        $('tm-back').addEventListener('click', () => { sound('click'); view = 'menu'; render(); });
        $('tm-send').addEventListener('click', send);
    }

    function canSend() {
        if (typeof channel === 'undefined' || !channel) return false;
        try {
            if (window.PosSync && PosSync.getStatus) { const s = PosSync.getStatus(); return s === 'online' || s === 'connecting'; }
        } catch (e) { /* 無視 */ }
        return true;
    }

    function send() {
        if (!items.length) return;
        const fail = () => {
            sound('error'); say('つうしん が できま せ ん。 てんいん を および ください');
            const m = $('tm-msg'); if (m) m.textContent = '注文を送信できません。店員をお呼びください。';
        };
        if (!canSend()) return fail();
        const now = Date.now();
        const order = {
            id: MY_ID + '_' + now.toString(36), code: 'SC' + String(Math.floor(Math.random() * 1000000)).padStart(6, '0'),
            items: items.map(i => Object.assign({}, i)), count: count(), total: sum(), memberBarcode: '', createdAt: now, senderId: MY_ID, time: now
        };
        try { channel.publish('self-checkout-order', order); } catch (e) { console.warn('[券売機] 送信に失敗:', e); return fail(); }
        lastOrder = order;   // publish の中で、4桁の番号 order.callNo が付く
        items = []; view = 'done'; sound('success'); render();
        clearTimeout(doneTimer);
        doneTimer = setTimeout(reset, DONE_MS);
    }

    function renderDone(host) {
        const o = lastOrder || {};
        host.innerHTML = '<div class="tm-center"><div class="tm-panel"><h2>ご注文を受け付けました</h2><p class="sub">お会計番号</p>' +
            `<div class="tm-numbox"><div class="tm-num">${esc(o.callNo || o.code)}</div></div>` +
            `<div class="tm-guide">この番号をレジでお伝えください</div><div class="tm-total"><span class="c">お支払い金額</span><span class="s">${yen(o.total)}</span></div>` +
            '<button type="button" class="tm-btn gray" id="tm-ok">閉じる</button></div></div>';
        $('tm-ok').addEventListener('click', () => { sound('click'); reset(); });
    }

    function reset() {
        clearTimeout(doneTimer);
        items = []; genre = 'すべて'; view = 'menu'; lastOrder = null; cartOpen = false; lastTouch = Date.now();
        render();
    }

    function show() {
        root().style.display = 'flex';
        document.body.classList.add('tm-on');
        reset();
    }

    function start() {
        try { localStorage.setItem(MODE_KEY, '1'); } catch (e) { alert('この端末では券売機を始められません（保存できません）'); return; }
        lockNow();                                   // お客様に見せる前に、店長ロック
        try { if (typeof showScreen === 'function') showScreen('home-screen'); } catch (e) { /* 無視 */ }
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        fsDenied = false;
        show();
        fullscreen();
    }

    function exit() {
        try { localStorage.removeItem(MODE_KEY); } catch (e) { /* 無視 */ }
        clearTimeout(doneTimer);
        items = [];
        hideTouchGuide();
        unlockEsc();   // 券売機をやめたら、ESC は通常どおりに戻す
        const r = $('ticket-machine-root'); if (r) r.style.display = 'none';
        document.body.classList.remove('tm-on');
        const o = $('haru-callno-overlay'); if (o) o.remove();
        sound('success');
        if (typeof goHome === 'function') goHome();
    }

    function requestExit() {
        sound('click');
        lockNow();   // 必ず、もう一度店長認証を求める
        if (typeof requestManagerAuth === 'function') requestManagerAuth(EXIT_TARGET);
    }

    (function hookAuth() {
        if (typeof window.openManagerAuthTarget !== 'function') { setTimeout(hookAuth, 300); return; }
        const original = window.openManagerAuthTarget;
        window.openManagerAuthTarget = function (target) {
            if (target === EXIT_TARGET) { exit(); return; }
            return original.apply(this, arguments);
        };
    })();

    // 券売機の間は、うしろの画面をキー操作で動かせないようにする（店長認証の入力は通す）
    // ※ ESC の長押し（全画面の解除）はブラウザ側の動作なので、ここでは止めない
    window.addEventListener('keydown', e => {
        if (!isOn()) return;
        const t = e.target;
        if (t instanceof Element && t.closest('#ticket-machine-root, #manager-auth-modal')) return;
        e.preventDefault(); e.stopImmediatePropagation();
    }, true);

    function ensureBlock() {
        const scr = $('migration-screen');
        if (!scr || $('ticket-machine-block')) return;
        const b = document.createElement('div');
        b.id = 'ticket-machine-block';
        b.className = 'migration-block';
        b.style.cssText = 'background:#f1f4f8;border:2px solid #b8c2d0;padding:15px;border-radius:6px;margin-bottom:15px';
        b.innerHTML = '<h3 class="migration-title" style="color:#12263f">🎫 券売機</h3>' +
            '<p class="migration-desc">この端末を、お客様が商品を選んで注文する画面にします。お支払いはレジで、お客様の4桁の番号を入力します。<br>' +
            '始めるときに店長ロックがかかり、全画面になります。全画面は ESC を長押ししないと解除されません（Chrome / Edge）。解除されても、画面にタッチすると全画面に戻ります。<br>' +
            '券売機をやめるときは、左下の🔒から店長認証をしてください。</p>' +
            '<button type="button" id="tm-start-btn" style="padding:12px 20px;border:none;border-radius:6px;background:#12263f;color:#fff;font-weight:bold;cursor:pointer;font-size:15px">🎫 券売機を始める（お客様に見せる）</button>';
        scr.appendChild(b);
        b.querySelector('#tm-start-btn').addEventListener('click', () => { sound('click'); start(); });
    }

    function tick() {
        ensureBlock();
        if (!isOn()) return;
        // 全画面が外れたままなら「タッチしてください」を出す（イベントを取りこぼした場合の保険）
        if (fsSupported() && !inFs() && !fsDenied && Date.now() - fsAskedAt > FS_GRACE_MS) showTouchGuide();
        if (view !== 'done' && (items.length || view !== 'menu') && Date.now() - lastTouch > IDLE_MS) { reset(); return; }
        // 起動直後は商品がまだ届いていないことがあるので、数が変わったら描き直す
        const grid = document.querySelector('#ticket-machine-root .tm-grid');
        if (grid && grid.dataset.count !== String(usableProducts().length)) renderMenu();
    }

    function boot() {
        setInterval(tick, 1000);
        if (isOn()) {
            lockNow(); show(); setTimeout(lockNow, 800);
            // ページを開き直した直後は自動で全画面にできないので、タッチしてもらう
            if (!inFs()) showTouchGuide();
        }
    }
    window.haruTicketMachine = { start, busy: () => isOn() && (items.length > 0 || view !== 'menu') };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
