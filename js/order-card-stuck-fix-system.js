// ==========================================
// order-card-stuck-fix-system.js
// ------------------------------------------
// 【直す不具合】ホームの長押し一覧（自動化バーコード一覧）に出る「ご注文」カードで、
//  ・消したはずのカードが、また一覧に出てきてしまう
//  ・出てきたカードは、商品をタップしても取り消し線（チェック）が付かず、
//    「受け渡し完了」も押せないので、ずっと残り続ける
//
// 【原因】order-checkout-display.js は、消した注文に「消した印」を付けていて、
//  印の付いた注文のチェック更新は無視する。ところが、消したあとにバックアップ復元や
//  同期で同じ注文が一覧のデータに戻ってくると、一覧には出るのに、チェックだけ
//  無視される状態になり、消す手段も無い（カードに✕ボタンも付いていなかった）。
//
// 【直し方】
//  ① 一覧のデータを読むときに、「消した印」の付いた注文は取り除く（戻ってきても出ない）
//  ② カードの左上に「✕」ボタンを付ける（確認のあと、その1件だけ消せる）
//
// order-checkout-display.js は編集せず、後から読み込んで上書きするフック方式。
// index_min.html の一番最後（order-checkout-display.js より後ろ）で読み込むこと。
// ==========================================
(function orderCardStuckFix() {
    'use strict';
    if (window.__orderCardStuckFixLoaded) return;
    window.__orderCardStuckFixLoaded = true;

    function tryHook() {
        if (typeof window.getOrderQueue !== 'function' ||
            typeof window.buildOrderCardInnerHTML !== 'function' ||
            typeof window.isOrderRemoved !== 'function' ||
            typeof window.saveOrderQueue !== 'function') {
            setTimeout(tryHook, 300);
            return;
        }

        // ① 消した印の付いた注文は、一覧のデータから取り除く
        const originalGetQueue = window.getOrderQueue;
        window.getOrderQueue = function () {
            const queue = originalGetQueue.apply(this, arguments);
            if (!Array.isArray(queue) || queue.length === 0) return queue;
            const alive = queue.filter(r => !(r && r.orderId && window.isOrderRemoved(r.orderId)));
            if (alive.length !== queue.length) {
                try { window.saveOrderQueue(alive); } catch (e) { /* 無視 */ }
            }
            return alive;
        };

        // ② カードの左上に「✕」ボタンを付ける
        const originalBuild = window.buildOrderCardInnerHTML;
        window.buildOrderCardInnerHTML = function (record) {
            const html = originalBuild.apply(this, arguments);
            if (!record || !record.orderId) return html;
            const btn =
                '<button type="button" class="order-checkout-home-block-delete-btn" aria-label="この注文カードを削除" ' +
                'onclick="confirmDeleteOrderHomeBlock(event, \'' + record.orderId + '\')" ' +
                'style="position:absolute; top:4px; left:6px; width:24px; height:24px; padding:0; border:none; ' +
                'background:transparent; font-size:16px; line-height:24px; font-weight:bold; cursor:pointer; color:#ffffff; z-index:2;">✕</button>';
            // タイトルがボタンに重ならないよう、少し右へずらす
            const shifted = html.replace('class="order-checkout-home-block-title" style="', 'class="order-checkout-home-block-title" style="padding-left:26px; ');
            return btn + shifted;
        };

        try { if (typeof window.renderAllOrderCards === 'function') window.renderAllOrderCards(); } catch (e) { /* 無視 */ }
    }
    tryHook();
})();
