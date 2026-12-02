// ==========================================
// product-reading-photo-system.js
// ------------------------------------------
// 【困っていたこと】
//  ① 商品名の読み上げが間違っていることがあるのに、読み方を自分で決められなかった
//  ② 商品の写真を、写真のアドレス（URL）では設定できなかった
//  ③ 商品を追加したとき、入力した内容どおりに反映されないところがあった
//     ・スキャンした未登録の商品を登録するとき、選んだ「ジャンル」が無視されて、いつも「その他商品」になっていた
//     ・税率に「0」を入れても、「10」に変わってしまっていた（商品追加・スキャン登録・商品編集の3か所）
//
// 【この機能】
//  ・商品に「読み方（ひらがな）」と「写真のURL」を持たせる（商品データの reading / photoUrl）
//     - 商品管理の「商品追加」／スキャンした未登録商品の登録／商品の編集 の3か所に入力欄を追加
//     - 読み方がある商品は、読み上げ（speak）のとき、商品名の代わりにその読み方で読む
//     - 読み方の横の「🔊 聞いてみる」で、登録前に読み上げを試せる
//     - 写真のURLは、レジ画面の商品ボタンの写真として使う（自分でアップした写真があれば、そちらが優先）
//       ※Googleドライブの共有リンク（…/file/d/xxx/view）も自動で表示用に変換する
//  ・上の③の2つの不具合を直す（ジャンルと税率が、入力どおりに反映される）
//  ・商品の編集画面で、あとから「商品名」も変えられるようにする
//  ・商品一覧の商品名の下に、読み方と写真の小さな表示を出す
//
// master-mgmt.js / register.js / index.html は直接編集しない（後から重ねる方式）。
// ※写真をレジ画面の商品ボタンに出すため、product-button-layout-system.js の1行だけ変更している
//   （「const img = images[k];」→ 自分の写真がなければ photoUrl を使う）
// ※master-mgmt.js のあとに読み込むこと（product-button-layout-system.js のあとで OK）
// ==========================================
(function productReadingPhotoSystem() {
    'use strict';
    if (window.haruProductReadingPhoto) return;

    const $ = id => document.getElementById(id);
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const sound = t => { try { if (typeof playSound === 'function') playSound(t); } catch (e) { /* 無視 */ } };
    const say = t => { try { if (typeof window.speak === 'function') window.speak(t); } catch (e) { /* 無視 */ } };

    function prodList() {
        try { return (typeof products !== 'undefined' && Array.isArray(products)) ? products : []; } catch (e) { return []; }
    }

    /* ---------- 入力値の整え ---------- */
    function cleanReading(raw) {
        return String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
    }
    // 写真URL：空 → ''、正しい → 整えたURL、おかしい → null
    function cleanPhotoUrl(raw) {
        let u = String(raw == null ? '' : raw).trim();
        if (!u) return '';
        const m = u.match(/^https?:\/\/drive\.google\.com\/file\/d\/([^/?#]+)/i) || u.match(/^https?:\/\/drive\.google\.com\/open\?id=([^&#]+)/i);
        if (m) u = 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w640';
        if (!/^https?:\/\/[^\s'"()<>\\]+$/i.test(u)) return null;
        return u;
    }
    function warnBadUrl() {
        sound('error');
        const msg = '写真のURLが正しくありません。https:// で始まるアドレスを入れてください。';
        const yomi = 'しゃしん の ゆーあーるえる が ただしく あり ませ ん';
        if (typeof showCustomConfirm === 'function') showCustomConfirm(msg, yomi, () => {}, true); else alert(msg);
    }

    /* ---------- 商品データへの反映・保存 ---------- */
    function applyExtras(target, ex) {
        if (!target) return;
        if (ex.reading) target.reading = ex.reading; else delete target.reading;
        if (ex.photoUrl) target.photoUrl = ex.photoUrl; else delete target.photoUrl;
        const t = parseInt(ex.taxRaw, 10);                 // 税率「0」も、そのまま反映する
        if (!isNaN(t) && t >= 0 && t <= 100) target.taxRate = t;
    }
    function persist() {
        try { localStorage.setItem('pos_products', JSON.stringify(prodList())); } catch (e) { console.warn('商品の保存に失敗:', e); }
        try { if (typeof window.haruPosBackupNow === 'function') window.haruPosBackupNow(); } catch (e) { /* 無視 */ }
        try { if (typeof window.renderProductTable === 'function') window.renderProductTable(); } catch (e) { /* 無視 */ }
        try { if (typeof window.generateCustomButtons === 'function') window.generateCustomButtons(); } catch (e) { /* 無視 */ }
    }

    /* ---------- 入力欄を足す ---------- */
    function previewBtn(getText) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = '🔊 聞いてみる';
        b.style.cssText = 'padding:6px 10px;font-size:13px;white-space:nowrap;cursor:pointer;';
        b.addEventListener('click', () => { const t = getText(); if (t) say(t); });
        return b;
    }
    function group(labelText, inputId, ph) {
        const d = document.createElement('div');
        d.className = 'modal-form-group';
        d.innerHTML = '<label class="modal-label">' + esc(labelText) + '</label>' +
            '<input id="' + inputId + '" class="modal-input" placeholder="' + esc(ph) + '" autocomplete="off">';
        return d;
    }

    function injectAddForm() {
        const name = $('new-prod-name');
        if (!name || $('new-prod-reading')) return;
        const r = document.createElement('input');
        r.id = 'new-prod-reading'; r.placeholder = '読み方（ひらがな）※空欄なら商品名のまま'; r.autocomplete = 'off'; r.style.minWidth = '220px';
        const u = document.createElement('input');
        u.id = 'new-prod-photo-url'; u.placeholder = '写真のURL（任意） https://...'; u.autocomplete = 'off'; u.style.minWidth = '240px';
        const pb = previewBtn(() => cleanReading(r.value) || (name.value || '').trim());
        name.insertAdjacentElement('afterend', r);
        r.insertAdjacentElement('afterend', pb);
        pb.insertAdjacentElement('afterend', u);
    }
    function injectUnknownModal() {
        const nameEl = $('unknown-prod-name-input');
        if (!nameEl || $('unknown-prod-reading-input')) return;
        const anchor = nameEl.closest('.modal-form-group') || nameEl.parentNode;
        const g1 = group('読み方（ひらがな）', 'unknown-prod-reading-input', '空欄なら商品名のまま読みます');
        g1.appendChild(previewBtn(() => cleanReading($('unknown-prod-reading-input').value) || (nameEl.value || '').trim()));
        const g2 = group('写真のURL（任意）', 'unknown-prod-photo-input', 'https://...');
        anchor.insertAdjacentElement('afterend', g1);
        g1.insertAdjacentElement('afterend', g2);
    }
    function injectEditModal() {
        const title = $('edit-prod-name-display');
        if (!title || $('edit-prod-reading-input')) return;
        const g0 = group('商品名', 'edit-prod-name-input', '商品名を入力');
        const g1 = group('読み方（ひらがな）', 'edit-prod-reading-input', '空欄なら商品名のまま読みます');
        g1.appendChild(previewBtn(() => cleanReading($('edit-prod-reading-input').value) || ($('edit-prod-name-input').value || '').trim()));
        const g2 = group('写真のURL（任意）', 'edit-prod-photo-input', 'https://...');
        title.insertAdjacentElement('afterend', g0);
        g0.insertAdjacentElement('afterend', g1);
        g1.insertAdjacentElement('afterend', g2);
    }
    function injectAll() { injectAddForm(); injectUnknownModal(); injectEditModal(); }

    /* ---------- 既存の関数をそっと包む ---------- */
    function wrap(name, make) {
        const f = window[name];
        if (typeof f !== 'function' || f.__haruRP) return typeof f === 'function';
        const w = make(f);
        w.__haruRP = true;
        window[name] = w;
        return true;
    }

    // 商品追加（管理画面）
    function hookAddProduct() {
        return wrap('addProduct', orig => function () {
            const nameEl = $('new-prod-name'), janEl = $('new-prod-jan'), taxEl = $('new-prod-tax');
            const rEl = $('new-prod-reading'), uEl = $('new-prod-photo-url');
            const name = nameEl ? nameEl.value.trim() : '';
            const jan = janEl ? janEl.value.trim() : '';
            const taxRaw = taxEl ? taxEl.value.trim() : '';
            const reading = cleanReading(rEl && rEl.value);
            const url = cleanPhotoUrl(uEl && uEl.value);
            if (url === null) { warnBadUrl(); return; }

            const r = orig.apply(this, arguments);

            try {
                // 追加に成功すると、元の関数が商品名の欄を空にする（失敗のときは残る）
                if (!name || (nameEl && nameEl.value !== '')) return r;
                const list = prodList();
                const target = jan ? list.find(p => p && p.jan === jan && p.name === name) : list[list.length - 1];
                if (!target || target.name !== name) return r;
                applyExtras(target, { reading, photoUrl: url, taxRaw });
                persist();
                if (rEl) rEl.value = '';
                if (uEl) uEl.value = '';
            } catch (e) { console.warn('[商品の読み方・写真] 追加後の反映に失敗:', e); }
            return r;
        });
    }

    // スキャンした未登録商品の登録
    //  元の関数は、ジャンルを「その他商品」に固定していて、その場でカートにも入れてしまう。
    //  カートに入る前に値を直せるよう、保存の瞬間（products.push）だけ、中身を整えてから通す。
    function hookSaveUnknownProd() {
        return wrap('saveUnknownProd', orig => function () {
            const g = $('unknown-prod-genre-input');
            const genre = g ? g.value : '';
            const taxEl = $('unknown-prod-tax-input');
            const taxRaw = taxEl ? taxEl.value.trim() : '';
            const reading = cleanReading(($('unknown-prod-reading-input') || {}).value);
            const url = cleanPhotoUrl(($('unknown-prod-photo-input') || {}).value);
            if (url === null) { warnBadUrl(); return; }

            const arr = prodList();
            arr.push = function (item) {
                try {
                    if (item && typeof item === 'object') {
                        if (genre) item.genre = genre;
                        if (reading) item.reading = reading;
                        if (url) item.photoUrl = url;
                        const t = parseInt(taxRaw, 10);
                        if (!isNaN(t) && t >= 0 && t <= 100) item.taxRate = t;
                    }
                } catch (e) { /* 無視 */ }
                return Array.prototype.push.apply(this, arguments);
            };
            try {
                return orig.apply(this, arguments);
            } finally {
                delete arr.push;     // 一時的な差し替えを元に戻す
            }
        });
    }
    function hookOpenUnknownProdModal() {
        return wrap('openUnknownProdModal', orig => function () {
            const r = orig.apply(this, arguments);
            try {
                const re = $('unknown-prod-reading-input'), ue = $('unknown-prod-photo-input'), g = $('unknown-prod-genre-input');
                if (re) re.value = '';
                if (ue) ue.value = '';
                if (g && Array.from(g.options).some(o => o.value === 'その他商品')) g.value = 'その他商品';
            } catch (e) { /* 無視 */ }
            return r;
        });
    }

    // 商品の編集
    function hookEditSingleProduct() {
        return wrap('editSingleProduct', orig => function (idx) {
            const r = orig.apply(this, arguments);
            try {
                const p = prodList()[idx];
                const ne = $('edit-prod-name-input'), re = $('edit-prod-reading-input'), ue = $('edit-prod-photo-input');
                if (ne) ne.value = (p && p.name) || '';
                if (re) re.value = (p && p.reading) || '';
                if (ue) ue.value = (p && p.photoUrl) || '';
            } catch (e) { /* 無視 */ }
            return r;
        });
    }
    function hookSaveEditProd() {
        return wrap('saveEditProd', orig => function () {
            const m = $('edit-prod-modal');
            let idx = (m && m.dataset) ? parseInt(m.dataset.index, 10) : NaN;
            if (isNaN(idx)) { try { idx = (typeof editingProdIndex !== 'undefined') ? editingProdIndex : -1; } catch (e) { idx = -1; } }
            const taxEl = $('edit-prod-tax-input');
            const taxRaw = taxEl ? taxEl.value.trim() : '';
            const reading = cleanReading(($('edit-prod-reading-input') || {}).value);
            const url = cleanPhotoUrl(($('edit-prod-photo-input') || {}).value);
            const newName = String(($('edit-prod-name-input') || {}).value || '').replace(/\s+/g, ' ').trim();
            if (url === null) { warnBadUrl(); return; }

            const r = orig.apply(this, arguments);

            try {
                // 保存に成功すると、元の関数が編集画面を閉じる（失敗のときは開いたまま）
                if (m && m.style.display === 'none' && idx >= 0 && prodList()[idx]) {
                    if (newName) prodList()[idx].name = newName;    // 商品名の変更（空欄のときは今の名前のまま）
                    applyExtras(prodList()[idx], { reading, photoUrl: url, taxRaw });
                    persist();
                }
            } catch (e) { console.warn('[商品の読み方・写真] 編集後の反映に失敗:', e); }
            return r;
        });
    }

    // 商品一覧：商品名の下に、読み方と写真を小さく出す
    function hookRenderProducts() {
        return wrap('renderProducts', orig => function () {
            const r = orig.apply(this, arguments);
            try { annotateRows(); } catch (e) { /* 無視 */ }
            return r;
        });
    }
    function annotateRows() {
        const tbody = $('product-tbody');
        if (!tbody) return;
        const list = prodList();
        tbody.querySelectorAll('tr').forEach(tr => {
            const cb = tr.querySelector('.prod-check');
            const cell = tr.children[2];
            if (!cb || !cell) return;
            const old = cell.querySelector('.haru-prod-extra');
            if (old) old.remove();
            const p = list[parseInt(cb.value, 10)];
            if (!p || (!p.reading && !p.photoUrl)) return;
            const d = document.createElement('div');
            d.className = 'haru-prod-extra';
            d.style.cssText = 'margin-top:3px;font-size:12px;color:#2e7d32;display:flex;align-items:center;gap:6px;flex-wrap:wrap;';
            if (p.reading) d.insertAdjacentHTML('beforeend', '<span>🔊 読み: ' + esc(p.reading) + '</span>');
            if (p.photoUrl) d.insertAdjacentHTML('beforeend', '<img src="' + esc(p.photoUrl) + '" alt="" style="height:30px;max-width:60px;object-fit:cover;border:1px solid #ccc;border-radius:3px;">');
            cell.appendChild(d);
        });
    }

    /* ---------- 読み上げ：読み方がある商品は、その読み方で読む ---------- */
    function applyReadings(text) {
        const list = prodList().filter(p => p && p.reading && p.name && p.reading !== p.name)
            .sort((a, b) => b.name.length - a.name.length);
        let out = text;
        list.forEach(p => { if (out.indexOf(p.name) !== -1) out = out.split(p.name).join(p.reading); });
        return out;
    }
    function hookSpeak() {
        const f = window.speak;
        if (typeof f !== 'function' || f.__haruRP) return typeof f === 'function';
        const w = function (text) {
            let args = arguments;
            try {
                if (typeof text === 'string') {
                    const t = applyReadings(text);
                    if (t !== text) { args = Array.prototype.slice.call(arguments); args[0] = t; }
                }
            } catch (e) { /* 無視 */ }
            return f.apply(this, args);
        };
        w.__haruRP = true;
        window.speak = w;
        return true;
    }

    /* ---------- 起動 ---------- */
    function installAll() {
        injectAll();
        const ok = [hookAddProduct(), hookSaveUnknownProd(), hookOpenUnknownProdModal(), hookEditSingleProduct(), hookSaveEditProd(), hookRenderProducts(), hookSpeak()];
        return ok.every(Boolean);
    }
    function start() {
        let tries = 0;
        (function loop() {
            if (installAll() || ++tries > 40) return;
            setTimeout(loop, 300);
        })();
        // ほかのファイルが speak を差し替えても、読み方がきくように保つ
        setInterval(() => { try { hookSpeak(); } catch (e) { /* 無視 */ } }, 2000);
    }

    window.haruProductReadingPhoto = { applyReadings, cleanPhotoUrl };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
