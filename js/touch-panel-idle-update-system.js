// ==========================================
// touch-panel-idle-update-system.js
// ------------------------------------------
// 【困っていたこと】
// update-notification-system.js は、タッチパネル（お客様の画面・お席案内）を出している端末だけは
// 「操作中の画面が消えるのを防ぐため」自動更新しない作りになっている。
// そのため、タッチパネルを出しっぱなしの端末が、いつまでも古い版のままだった。
//
// 【この機能】
// タッチパネルを出している端末が「誰も触らないまま 3分」たったときだけ、
// 新しい版があれば自動で更新（リロード）する。
//  ・触っている間（指で押す・スクロール・バーコード入力など）は、これまでどおり更新しない
//  ・同じ版への自動更新は1タブ1回まで（古いキャッシュが残っても、無限に再読み込みしない）
//  ・タッチパネルを出していない端末は、update-notification-system.js 側の自動更新に任せる
//
// ※update-notification-system.js より「後」に読み込むこと（その中の関数・APP_VERSION を使うため）
// ==========================================
(function touchPanelIdleUpdate() {
    'use strict';
    if (window.haruTpIdleUpdate) return;

    const IDLE_MS  = 3 * 60 * 1000;   // 誰も触らないまま、この時間がたったら更新してよい（変えるときはここ）
    const CHECK_MS = 30 * 1000;       // 何秒ごとに見に行くか
    const DONE_KEY = 'pos_tp_idle_update_done_version';

    let lastActive = Date.now();
    let checking = false;

    const markActive = () => { lastActive = Date.now(); };
    ['pointerdown', 'touchstart', 'mousedown', 'keydown', 'wheel', 'scroll'].forEach(ev => {
        document.addEventListener(ev, markActive, { capture: true, passive: true });
    });

    const inTouchPanel = () => {
        try { return typeof isTouchPanelInUse === 'function' && !!isTouchPanelInUse(); } catch (e) { return false; }
    };

    async function fetchLatestVersion() {
        if (typeof getSelfScriptUrl !== 'function') return null;
        const url = getSelfScriptUrl();
        if (!url) return null;
        const res = await fetch(url + (url.includes('?') ? '&' : '?') + '_=' + Date.now(), { cache: 'no-store' });
        if (!res.ok) return null;
        const m = (await res.text()).match(/const\s+APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
        return m ? m[1] : null;
    }

    // update-notification-system.js の「リロード」ボタンと同じ手順（古いキャッシュを消してから再読み込み）
    async function clearCachesAndReload() {
        try {
            if ('caches' in window) {
                const keys = await caches.keys();
                await Promise.all(keys.map(k => caches.delete(k)));
            }
            if ('serviceWorker' in navigator) {
                const regs = await navigator.serviceWorker.getRegistrations();
                await Promise.all(regs.map(r => r.unregister()));
            }
            if (typeof refreshAppAssetsBypassingHttpCache === 'function') await refreshAppAssetsBypassingHttpCache();
        } catch (err) {
            console.warn('[タッチパネル自動更新] キャッシュ削除に失敗（そのままリロードします）:', err);
        } finally {
            location.reload();
        }
    }

    async function tick() {
        if (checking) return;
        if (!inTouchPanel()) return;                    // 他の画面は update-notification-system.js が自動更新する
        if (Date.now() - lastActive < IDLE_MS) return;  // まだ誰かが触っている
        checking = true;
        try {
            const latest = await fetchLatestVersion();
            if (!latest || typeof APP_VERSION === 'undefined' || typeof isNewerAppVersion !== 'function') return;
            if (!isNewerAppVersion(latest, APP_VERSION)) return;
            try { if (sessionStorage.getItem(DONE_KEY) === latest) return; } catch (e) { /* 無視 */ }
            // 確認している間に誰かが触ったら、今回はやめる
            if (!inTouchPanel() || Date.now() - lastActive < IDLE_MS) return;
            try { sessionStorage.setItem(DONE_KEY, latest); } catch (e) { /* 無視 */ }
            await clearCachesAndReload();
        } catch (err) {
            console.warn('[タッチパネル自動更新] 確認に失敗しました（通信エラーの可能性）:', err);
        } finally {
            checking = false;
        }
    }

    window.haruTpIdleUpdate = { tick };
    setInterval(tick, CHECK_MS);
})();
