// ==========================================
// ハイテク音声レジスター - 割引バーコード登録・自動適用システム
// 1つのバーコードに以下を自由に組み合わせて登録できる:
//   ① 自動追加する商品（複数種類・数量指定可）
//   ② 割引（％値引き または 円値引き）
// レジ画面でそのバーコードをスキャンすると、登録した内容が
// まとめて自動的にカートへ反映される。
//
// データ形式（1件）:
// {
//   barcode: string,
//   name: string,
//   enabled: true/false,
//   products: [ { jan: string, qty: number }, ... ],  // 空配列可
//   discount: { type: 'percent'|'yen', value: number } | null
// }
// ==========================================

// 登録済みの割引バーコード一覧
let discountBarcodes = JSON.parse(localStorage.getItem('pos_discounts') || '[]');

// 編集中のインデックス
let editingDiscIndex = -1;

// 新規登録フォーム／編集モーダルで「仮組み」している商品リスト
let newDiscStagedProducts = [];
let editDiscStagedProducts = [];

// 同じ取引内で二重適用しないための管理（バーコード単位）
let usedDiscountBarcodesInTransaction = new Set();
// 「使い切りバーコード」として今回の会計で使用されたものを記録し、会計成立と同時に削除する
let usedOneTimeDiscBarcodesInTransaction = new Set();

// 年齢確認待ちで一時中断している割引処理のキュー
let pendingDiscountQueue = null; // { disc, idx, remainingQtyForRow }

/* =========================================================
   一覧表示・フォーム初期化
   ========================================================= */
function renderDiscounts() {
    populateProductSelect(document.getElementById('new-disc-product-select'));
    populateProductSelect(document.getElementById('edit-disc-product-select'));
    renderStagedProductRows('new');
    renderStagedProductRows('edit');

    const tbody = document.getElementById('discount-tbody');
    if (tbody) {
        tbody.innerHTML = '';

        // 通常一覧にはアーカイブ済み（使用済み）のものは表示しない。
        // index は discountBarcodes 配列全体でのインデックスをそのまま使う
        // （他の関数がこのindexを使って配列を操作するため）。
        const activeList = discountBarcodes
            .map((disc, index) => ({ disc, index }))
            .filter(({ disc }) => !disc.archived);

        if (activeList.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:#999;">まだ自動化バーコード作成が登録されていません</td></tr>';
        } else {
            activeList.forEach(({ disc, index }) => {
                const contentText = getDiscountContentText(disc);
                const enabled = disc.enabled !== false;
                const statusBtnStyle = enabled ? 'background:#2e7d32;' : 'background:#9e9e9e;';
                const statusLabel = enabled ? '✅ 有効' : '⛔ 無効';

                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td style="font-family:monospace; font-weight:bold; color:#0066cc;">${disc.barcode}</td>
                    <td><b>🏷️ ${discDisplayName(disc)}</b></td>
                    <td style="line-height:1.6;">${contentText}</td>
                    <td><button class="select-btn" style="${statusBtnStyle}" onclick="toggleDiscountEnabled(${index})">${statusLabel}</button></td>
                    <td>
                        <button class="select-btn" onclick="editDiscountBarcode(${index})" style="background:#ff9800; margin-right:6px;">変更</button>
                        <button class="del-btn" onclick="deleteDiscountBarcode(${index})">削除</button>
                    </td>
                `;
                tbody.appendChild(tr);
            });
        }
    }

    renderArchivedDiscounts();
}

// 「使い切り」で使用済みになったバーコードの一覧を表示する（削除はせずアーカイブとして残す）。
// 返金・取引取消が発生した際に内容を確認したり、「復元」して再度使えるようにできる。
function renderArchivedDiscounts() {
    const tbody = document.getElementById('discount-archive-tbody');
    const section = document.getElementById('discount-archive-section');
    if (!tbody) return;
    tbody.innerHTML = '';

    const archivedList = discountBarcodes
        .map((disc, index) => ({ disc, index }))
        .filter(({ disc }) => disc.archived);

    if (section) section.style.display = archivedList.length > 0 ? 'block' : 'none';
    if (archivedList.length === 0) return;

    // 新しく使用済みになったものが上に来るように表示する
    archivedList.sort((a, b) => (b.disc.archivedAt || 0) - (a.disc.archivedAt || 0));

    archivedList.forEach(({ disc, index }) => {
        const contentText = getDiscountContentText(disc);
        const archivedAtLabel = disc.archivedAt ? new Date(disc.archivedAt).toLocaleString('ja-JP') : '不明';

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td style="font-family:monospace; font-weight:bold; color:#888;">${disc.barcode}</td>
            <td><b>🏷️ ${discDisplayName(disc)}</b></td>
            <td style="line-height:1.6;">${contentText}</td>
            <td style="font-size:12px; color:#888; white-space:nowrap;">${archivedAtLabel}</td>
            <td>
                <button class="select-btn" onclick="restoreDiscountBarcode(${index})" style="background:#1565c0; margin-right:6px;">↩️ 復元</button>
                <button class="del-btn" onclick="permanentlyDeleteDiscountBarcode(${index})">完全に削除</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

// 表示用の名前を返す
// 【不具合修正】割引名（disc.name）は入力必須ではなくなったため、
// 未入力の場合に一覧・確認ダイアログ・音声案内などで空欄や"undefined"に
// ならないよう、表示のたびにこの関数を通してフォールバック文言を補う。
function discDisplayName(disc) {
    return (disc && disc.name && disc.name.trim()) ? disc.name.trim() : '（名称未設定）';
}

// 内容列（商品追加＋割引の複数表示に対応）
function getDiscountContentText(disc) {
    const parts = [];
    const productList = disc.products || [];

    if (productList.length > 0) {
        const productParts = productList.map(row => {
            const prod = (typeof products !== 'undefined') ? products.find(p => p.jan === row.jan) : null;
            return prod ? `${prod.name} ×${row.qty}` : `<span style="color:#d32f2f;">不明な商品(${row.jan})</span>`;
        });
        parts.push(`📦 商品自動追加: ${productParts.join('、')}`);
    }

    if (disc.discount) {
        const d = disc.discount;
        parts.push(d.type === 'percent' ? `💴 ${d.value}% 値引き` : `💴 ¥${(d.value || 0).toLocaleString()} 値引き`);
    }

    if (disc.validFrom || disc.validTo) {
        const from = formatDiscountBoundary(disc.validFrom) || '指定なし';
        const to = formatDiscountBoundary(disc.validTo) || '指定なし';
        parts.push(`📅 適用期間: ${from} 〜 ${to}`);
    }

    if (disc.oneTime) {
        parts.push(`♻️ 使い切り（会計成立後は使用済みとしてアーカイブされます）`);
    }

    if (parts.length === 0) return '-';
    return parts.join('<br>');
}

// 商品選択プルダウンに登録商品を流し込む
function populateProductSelect(selectEl) {
    if (!selectEl || typeof products === 'undefined') return;
    const currentVal = selectEl.value;
    selectEl.innerHTML = '';
    if (products.length === 0) {
        selectEl.innerHTML = '<option value="">（商品が登録されていません）</option>';
        return;
    }
    products.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.jan;
        opt.innerText = `${p.name} (¥${p.price.toLocaleString()})`;
        selectEl.appendChild(opt);
    });
    if (currentVal) selectEl.value = currentVal;
}

// 割引の入力欄（％/円 + 値）の表示切り替え
function toggleDiscValueRow(prefix) {
    const checkbox = document.getElementById(`${prefix}-disc-use-discount`);
    const row = document.getElementById(`${prefix}-disc-value-row`);
    if (!checkbox || !row) return;
    row.style.display = checkbox.checked ? 'flex' : 'none';
}

/* =========================================================
   自動追加する商品の「仮組みリスト」操作
   ========================================================= */
function addStagedProductRow(prefix) {
    const select = document.getElementById(`${prefix}-disc-product-select`);
    const qtyInput = document.getElementById(`${prefix}-disc-product-qty`);
    if (!select || !select.value) {
        if (typeof playSound === 'function') playSound('error');
        return;
    }
    const jan = select.value;
    const qty = (parseInt(qtyInput.value) > 0) ? parseInt(qtyInput.value) : 1;
    const stagedArr = (prefix === 'new') ? newDiscStagedProducts : editDiscStagedProducts;

    const existing = stagedArr.find(r => r.jan === jan);
    if (existing) {
        existing.qty += qty;
    } else {
        stagedArr.push({ jan, qty });
    }

    if (qtyInput) qtyInput.value = '1';
    if (typeof playSound === 'function') playSound('click');
    renderStagedProductRows(prefix);
}

function removeStagedProductRow(prefix, idx) {
    const stagedArr = (prefix === 'new') ? newDiscStagedProducts : editDiscStagedProducts;
    stagedArr.splice(idx, 1);
    if (typeof playSound === 'function') playSound('click');
    renderStagedProductRows(prefix);
}

function renderStagedProductRows(prefix) {
    const container = document.getElementById(`${prefix}-disc-product-list`);
    if (!container) return;
    const stagedArr = (prefix === 'new') ? newDiscStagedProducts : editDiscStagedProducts;

    if (stagedArr.length === 0) {
        container.innerHTML = '<div style="color:#999; font-size:13px;">（まだ商品が追加されていません）</div>';
        return;
    }

    container.innerHTML = stagedArr.map((row, idx) => {
        const prod = (typeof products !== 'undefined') ? products.find(p => p.jan === row.jan) : null;
        const label = prod ? `${prod.name} × ${row.qty}` : `（不明な商品: ${row.jan}） × ${row.qty}`;
        return `<div style="display:flex; justify-content:space-between; align-items:center; background:#fff; border:1px solid #ddd; border-radius:4px; padding:6px 10px; margin-bottom:4px; font-size:14px;">
            <span>📦 ${label}</span>
            <button type="button" onclick="removeStagedProductRow('${prefix}', ${idx})" style="background:#f44336; color:white; border:none; border-radius:4px; padding:2px 10px; cursor:pointer; font-weight:bold;">×</button>
        </div>`;
    }).join('');
}

// 【改良】適用期間は「日付＋時刻」（例: 2026-11-16T15:30）まで指定できる。
// 以前の「日付だけ」（YYYY-MM-DD）の登録済みデータも、そのまま使える：
//   ・開始が日付だけ → その日の 0:00 から
//   ・終了が日付だけ → その日の 23:59:59 まで（従来どおり、終了日当日は使える）
function parseDiscountBoundary(str, isEnd) {
    if (!str) return null;
    const s = String(str);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        const t = new Date(s + (isEnd ? 'T23:59:59.999' : 'T00:00:00')).getTime();
        return isNaN(t) ? null : t;
    }
    const t = new Date(s).getTime();
    return isNaN(t) ? null : t;
}

// 画面に出す文字（2026-11-16T15:30 → 2026-11-16 15:30）
function formatDiscountBoundary(str) {
    return str ? String(str).replace('T', ' ') : '';
}

// 編集画面の入力欄（datetime-local）に入れる値。日付だけの古いデータは時刻を補う
function toDatetimeLocalValue(str, isEnd) {
    if (!str) return '';
    const s = String(str);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s + (isEnd ? 'T23:59' : 'T00:00');
    return s;
}

// バーコードの適用期間チェック（どちらか未設定なら、その側は期限なし扱い）
function isDiscountBarcodeInValidPeriod(disc) {
    if (!disc.validFrom && !disc.validTo) return true;
    const now = Date.now();
    const from = parseDiscountBoundary(disc.validFrom, false);
    const to = parseDiscountBoundary(disc.validTo, true);
    if (from !== null && now < from) return false;
    if (to !== null && now > to) return false;
    return true;
}

/* =========================================================
   新規登録
   ========================================================= */
function addDiscountBarcode() {
    const barcodeInput = document.getElementById('new-disc-barcode');
    const nameInput = document.getElementById('new-disc-name');
    const useDiscountCb = document.getElementById('new-disc-use-discount');
    const typeInput = document.getElementById('new-disc-type');
    const valueInput = document.getElementById('new-disc-value');
    const dateFromInput = document.getElementById('new-disc-date-from');
    const dateToInput = document.getElementById('new-disc-date-to');
    const oneTimeCb = document.getElementById('new-disc-one-time');

    const barcode = (barcodeInput && barcodeInput.value.trim()) ? barcodeInput.value.trim() : Date.now().toString();
    // 【不具合修正】割引名（name）は必須ではなくなった。未入力のまま登録できる
    // （一覧・確認ダイアログ・音声案内などでの表示は discDisplayName() がフォールバックする）。
    const name = nameInput ? nameInput.value.trim() : '';
    const useDiscount = useDiscountCb ? useDiscountCb.checked : false;

    if (newDiscStagedProducts.length === 0 && !useDiscount) {
        if (typeof playSound === 'function') playSound('error');
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm("「自動追加する商品」または「割引」のどちらか一方以上を設定してください。", "しょうひん の じどう ついか か、 わりびき の どちらか いちいじょう を せってい し て ください。", () => {}, true);
        }
        return;
    }

    let discountObj = null;
    if (useDiscount) {
        const type = typeInput ? typeInput.value : 'percent';
        const value = valueInput ? parseInt(valueInput.value) : NaN;
        if (isNaN(value) || value <= 0 || (type === 'percent' && value > 100)) {
            if (typeof playSound === 'function') playSound('error');
            if (typeof showCustomConfirm === 'function') {
                showCustomConfirm("正しい値引き値を入力してください（パーセントは100%以下）。", "ただしい ねびきち を にゅうりょく し て ください。", () => {}, true);
            }
            return;
        }
        discountObj = { type, value };
    }

    const discData = {
        barcode,
        name,
        enabled: true,
        products: JSON.parse(JSON.stringify(newDiscStagedProducts)),
        discount: discountObj,
        validFrom: dateFromInput && dateFromInput.value ? dateFromInput.value : null,
        validTo: dateToInput && dateToInput.value ? dateToInput.value : null,
        oneTime: oneTimeCb ? oneTimeCb.checked : false
    };

    // 【重複チェック】discountBarcodes配列には、使用済み（アーカイブ）になったものも
    // 削除されずそのまま残っている（archived:trueフラグが付くだけ）ため、
    // ここでの findIndex は通常の有効なバーコードだけでなく、アーカイブ済みのものとも
    // 重複していないかを確認できる。
    const existingIndex = discountBarcodes.findIndex(d => d.barcode === barcode);

    if (existingIndex !== -1 && discountBarcodes[existingIndex].archived) {
        // 使用済み（アーカイブ）のバーコードと同じ番号 → 過去の使用履歴が消えてしまうため、
        // 確認なしでの上書きはさせない（登録をブロックする）。
        const oldName = discDisplayName(discountBarcodes[existingIndex]);
        if (typeof playSound === 'function') playSound('error');
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm(
                `このバーコード番号「${barcode}」は、使用済み（アーカイブ）の自動化バーコード「${oldName}」ですでに使われています。このまま登録すると過去の使用履歴が失われるため登録できません。別のバーコード番号を使うか、「使用済み一覧」からそのバーコードを完全に削除してから登録し直してください。`,
                "この ばーこーど ばんごう は、 しようずみ の ものと じゅうふく し て い ます。",
                () => {},
                true
            );
        }
        return;
    }

    if (existingIndex !== -1) {
        // 有効な（アーカイブされていない）既存バーコードと重複 → 上書き前に必ず確認する
        const oldName = discDisplayName(discountBarcodes[existingIndex]);
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm(
                `このバーコード番号「${barcode}」は、すでに登録されている自動化バーコード「${oldName}」と同じです。内容を上書きしますか？`,
                "この ばーこーど ばんごう は、 すでに とうろく さ れ て い ます。 うわがき し ます か？",
                (res) => {
                    if (!res) return;
                    finalizeAddDiscountBarcode(discData, existingIndex);
                },
                true
            );
        }
        return;
    }

    finalizeAddDiscountBarcode(discData, -1);
}

// addDiscountBarcode() の実際の保存処理（重複チェック・確認後に呼ばれる）
function finalizeAddDiscountBarcode(discData, existingIndex) {
    // タッチパネルから注文が送られた時は、必ずホームの一覧に出す。
    // （discount-home-visibility-toggle.js が、この端末のフォームのチェックを読んで
    // hideFromHome を付けるため、チェックが残っていると注文が一覧に出なかった）
    if (window.__tpOrderRegistering && discData && typeof discData === 'object') {
        discData.hideFromHome = false;
    }
    if (existingIndex !== -1) {
        discountBarcodes[existingIndex] = discData;
        // 読み上げは、タッチパネルから注文が送られた時だけ（一覧の操作・手動登録では読み上げない）
        if (window.__tpOrderRegistering && typeof speak === 'function') speak("ついかのごちゅうもんです。");
    } else {
        discountBarcodes.push(discData);
        if (window.__tpOrderRegistering && typeof speak === 'function') speak("ついかのごちゅうもんです。");
    }

    saveDiscounts();

    // フォームをリセット
    const barcodeInput = document.getElementById('new-disc-barcode');
    const nameInput = document.getElementById('new-disc-name');
    const useDiscountCb = document.getElementById('new-disc-use-discount');
    const valueInput = document.getElementById('new-disc-value');
    const dateFromInput = document.getElementById('new-disc-date-from');
    const dateToInput = document.getElementById('new-disc-date-to');
    const oneTimeCb = document.getElementById('new-disc-one-time');

    if (barcodeInput) barcodeInput.value = '';
    if (nameInput) nameInput.value = '';
    if (valueInput) valueInput.value = '';
    if (useDiscountCb) useDiscountCb.checked = false;
    if (dateFromInput) dateFromInput.value = '';
    if (dateToInput) dateToInput.value = '';
    if (oneTimeCb) oneTimeCb.checked = true;
    toggleDiscValueRow('new');
    newDiscStagedProducts = [];

    renderDiscounts();
    if (typeof playSound === 'function') playSound('success');
}

/* =========================================================
   編集
   ========================================================= */
function editDiscountBarcode(index) {
    if (typeof playSound === 'function') playSound('click');
    editingDiscIndex = index;
    const disc = discountBarcodes[index];
    if (!disc) return;

    const modal = document.getElementById('edit-disc-modal');
    if (modal) {
        modal.dataset.index = index;
        modal.style.display = 'flex';
    }

    const nameDisp = document.getElementById('edit-disc-name-display');
    if (nameDisp) nameDisp.innerText = `${discDisplayName(disc)} の編集 (バーコード: ${disc.barcode})`;

    document.getElementById('edit-disc-name-input').value = disc.name;

    editDiscStagedProducts = JSON.parse(JSON.stringify(disc.products || []));
    populateProductSelect(document.getElementById('edit-disc-product-select'));
    renderStagedProductRows('edit');

    const useDiscCb = document.getElementById('edit-disc-use-discount');
    if (disc.discount) {
        if (useDiscCb) useDiscCb.checked = true;
        document.getElementById('edit-disc-type').value = disc.discount.type;
        document.getElementById('edit-disc-value').value = disc.discount.value;
    } else {
        if (useDiscCb) useDiscCb.checked = false;
        document.getElementById('edit-disc-type').value = 'percent';
        document.getElementById('edit-disc-value').value = '';
    }
    toggleDiscValueRow('edit');

    const dateFromInput = document.getElementById('edit-disc-date-from');
    const dateToInput = document.getElementById('edit-disc-date-to');
    if (dateFromInput) dateFromInput.value = toDatetimeLocalValue(disc.validFrom, false);
    if (dateToInput) dateToInput.value = toDatetimeLocalValue(disc.validTo, true);
    const oneTimeCb = document.getElementById('edit-disc-one-time');
    if (oneTimeCb) oneTimeCb.checked = !!disc.oneTime;

    const err = document.getElementById('edit-disc-error');
    if (err) err.style.display = 'none';

    if (typeof speak === 'function') speak("わりびき バーコード の へんこう");
}

function closeEditDiscModal() {
    if (typeof playSound === 'function') playSound('click');
    const modal = document.getElementById('edit-disc-modal');
    if (modal) modal.style.display = 'none';
    editingDiscIndex = -1;
    editDiscStagedProducts = [];
}

function saveEditDisc() {
    const modal = document.getElementById('edit-disc-modal');
    const index = modal ? parseInt(modal.dataset.index) : editingDiscIndex;
    if (index < 0 || !discountBarcodes[index]) return;

    const name = document.getElementById('edit-disc-name-input').value.trim();
    const useDiscount = document.getElementById('edit-disc-use-discount').checked;
    const err = document.getElementById('edit-disc-error');

    // 【不具合修正】割引名（name）は必須ではなくなった。空欄のまま保存できる。
    if (editDiscStagedProducts.length === 0 && !useDiscount) {
        if (err) err.style.display = 'block';
        if (typeof playSound === 'function') playSound('error');
        return;
    }

    let discountObj = null;
    if (useDiscount) {
        const type = document.getElementById('edit-disc-type').value;
        const value = parseInt(document.getElementById('edit-disc-value').value);
        if (isNaN(value) || value <= 0 || (type === 'percent' && value > 100)) {
            if (err) err.style.display = 'block';
            if (typeof playSound === 'function') playSound('error');
            return;
        }
        discountObj = { type, value };
    }

    const disc = discountBarcodes[index];
    disc.name = name;
    disc.products = JSON.parse(JSON.stringify(editDiscStagedProducts));
    disc.discount = discountObj;
    const dateFromInput = document.getElementById('edit-disc-date-from');
    const dateToInput = document.getElementById('edit-disc-date-to');
    disc.validFrom = dateFromInput && dateFromInput.value ? dateFromInput.value : null;
    disc.validTo = dateToInput && dateToInput.value ? dateToInput.value : null;
    const oneTimeCb = document.getElementById('edit-disc-one-time');
    disc.oneTime = oneTimeCb ? oneTimeCb.checked : false;

    if (err) err.style.display = 'none';
    saveDiscounts();
    closeEditDiscModal();
    renderDiscounts();
    if (typeof playSound === 'function') playSound('success');
    if (typeof speak === 'function') speak("ほぞん し まし た");
}

function toggleDiscountEnabled(index) {
    const disc = discountBarcodes[index];
    if (!disc) return;
    disc.enabled = !(disc.enabled !== false);
    saveDiscounts();
    if (typeof playSound === 'function') playSound('click');
    renderDiscounts();
}

function deleteDiscountBarcode(index) {
    const disc = discountBarcodes[index];
    if (!disc) return;
    if (typeof showCustomConfirm === 'function') {
        showCustomConfirm(
            `自動化バーコード作成「${discDisplayName(disc)}」を削除しますか？`,
            "この 自動化バーコード作成 を さくじょ し ます か？",
            (res) => {
                if (!res) return;
                discountBarcodes.splice(index, 1);
                saveDiscounts();
                if (typeof playSound === 'function') playSound('click');
                renderDiscounts();
                if (typeof speak === 'function') speak("さくじょ し まし た");
            },
            true
        );
    }
}

/* =========================================================
   Firebase経由での複数端末同期（マージ方式）
   このお店で使っている他の端末（スマホ・レジ端末・タッチパネルなど）にも
   登録した自動化バーコードをリアルタイムで反映する。

   【不具合修正：他の端末で作ったバーコードが連携されない／消える／アーカイブが復活する】
   以前は「送られてきた一覧で、自分の一覧を丸ごと置き換える」方式だったため、
     ・2台がほぼ同時にバーコードを作ると、あとから届いた方の一覧で、もう片方が作った分が消える
     ・開いたばかりの端末など、古い一覧を持った端末が1件作るだけで、全端末の一覧が古い状態に戻る
     ・自分が送った一覧が、自分に「古い内容のまま」戻ってきて、直前の変更（アーカイブ等）を巻き戻す
   といったことが起きていた。
   今回から、一覧を丸ごと置き換えず、バーコードごとに「新しい方を残す」マージ方式にした。
     ・各バーコードに updatedAt（最後に変更した時刻）を付け、同じ番号なら新しい方を採用する
     ・削除は「消した印（deleted）」として一緒に送り、他の端末でも消えるようにする
       （印が無いと、マージした時に消したものが復活してしまうため）
     ・自分が送ったものが戻ってきても無視する
     ・相手に足りないものが自分にあれば、少し待ってから送り直す（取りこぼしの自動回復）
   saveDiscounts() を呼ぶ既存の処理（作成・編集・アーカイブ・復元・削除など）は、
   そのまま変更なしで動く（変更・削除は、保存の直前に前回との差分から自動で検出する）。
   ※古い版のままの端末が混ざっていると、その端末の操作は従来どおり上書きになる。
     全端末を新しい版に更新すること。
   ========================================================= */
const DISC_TOMB_KEY = 'pos_discounts_deleted';
const DISC_TOMB_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

// 端末ごとの時計のずれで「新しい・古い」が逆転しないよう、できるだけサーバー時刻を使う
function discNow() {
    try {
        if (window.PosSync && typeof window.PosSync.serverNow === 'function') return window.PosSync.serverNow();
    } catch (e) { /* 無視 */ }
    return Date.now();
}

function discLoadTombstones() {
    try {
        const o = JSON.parse(localStorage.getItem(DISC_TOMB_KEY) || '{}');
        return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
    } catch (e) { return {}; }
}

function discSaveTombstones(t) {
    const limit = discNow() - DISC_TOMB_KEEP_MS;
    Object.keys(t).forEach(k => { if ((Number(t[k]) || 0) < limit) delete t[k]; });
    try { localStorage.setItem(DISC_TOMB_KEY, JSON.stringify(t)); } catch (e) { /* 無視 */ }
}

function discPlain(d) {
    const c = Object.assign({}, d);
    delete c.updatedAt;
    return JSON.stringify(c);
}

function discComputeSnapshot(list) {
    const snap = {};
    (list || []).forEach(d => {
        if (d && d.barcode !== undefined && d.barcode !== null) snap[String(d.barcode)] = discPlain(d);
    });
    return snap;
}

// 「前回保存（または他端末から受信）した時点の中身」。ここと比べて、変わったバーコードに updatedAt を付け、
// 無くなったバーコードには「消した印」を付ける
let discSnapshot = discComputeSnapshot(discountBarcodes);

function discStampChanges() {
    const now = discNow();
    const cur = discComputeSnapshot(discountBarcodes);
    discountBarcodes.forEach(d => {
        if (!d || d.barcode === undefined || d.barcode === null) return;
        const k = String(d.barcode);
        if (discSnapshot[k] !== cur[k]) d.updatedAt = now;
    });
    const tomb = discLoadTombstones();
    let tombChanged = false;
    Object.keys(discSnapshot).forEach(k => {
        if (!(k in cur)) { tomb[k] = now; tombChanged = true; }
    });
    if (tombChanged) discSaveTombstones(tomb);
    discSnapshot = cur;
}

function saveDiscounts() {
    discStampChanges();
    localStorage.setItem('pos_discounts', JSON.stringify(discountBarcodes));
    if (typeof window.haruPosBackupNow === 'function') window.haruPosBackupNow();
    broadcastDiscounts();
    if (typeof discStateSchedulePush === 'function') discStateSchedulePush(800);
}

function broadcastDiscounts() {
    if (typeof channel !== 'undefined' && channel) {
        try {
            channel.publish('discount-sync', {
                discounts: discountBarcodes,
                deleted: discLoadTombstones(),
                time: Date.now(),
                senderId: (typeof SYNC_DEVICE_ID !== 'undefined') ? SYNC_DEVICE_ID : null
            });
        } catch (err) {
            console.warn('割引バーコードの同期送信に失敗しました:', err);
        }
    }
}

// 受信した一覧を、いまの一覧に混ぜる。戻り値：相手に足りないものが自分にあるか（true なら送り直す）
function discMergeRemote(remoteList, remoteTomb) {
    const tomb = discLoadTombstones();
    Object.keys(remoteTomb || {}).forEach(k => {
        const t = Number(remoteTomb[k]) || 0;
        if (t > (Number(tomb[k]) || 0)) tomb[k] = t;
    });

    const map = new Map();
    const order = [];
    const consider = (d) => {
        if (!d || d.barcode === undefined || d.barcode === null) return;
        const k = String(d.barcode);
        const cur = map.get(k);
        if (!cur) { map.set(k, d); order.push(k); return; }
        const a = Number(cur.updatedAt) || 0;
        const b = Number(d.updatedAt) || 0;
        // 新しい方を採用。同じ時刻なら、どの端末でも同じ結果になるよう文字列の比較で決める
        if (b > a || (b === a && JSON.stringify(d) > JSON.stringify(cur))) map.set(k, d);
    };
    (discountBarcodes || []).forEach(consider);
    remoteList.forEach(consider);

    const merged = [];
    order.forEach(k => {
        const d = map.get(k);
        const del = Number(tomb[k]) || 0;
        // 消した印の方が新しいか同じなら、消えたものとして扱う（消したあとに作り直したものは updatedAt が新しいので残る）
        if (del && del >= (Number(d.updatedAt) || 0)) return;
        merged.push(d);
    });

    const remoteMap = new Map();
    remoteList.forEach(d => { if (d && d.barcode !== undefined && d.barcode !== null) remoteMap.set(String(d.barcode), d); });
    let remoteLacks = false;
    merged.forEach(d => {
        const r = remoteMap.get(String(d.barcode));
        if (!r || JSON.stringify(r) !== JSON.stringify(d)) remoteLacks = true;
    });
    Object.keys(tomb).forEach(k => {
        if ((Number(remoteTomb && remoteTomb[k]) || 0) < (Number(tomb[k]) || 0)) remoteLacks = true;
    });

    discountBarcodes = merged;
    discSaveTombstones(tomb);
    try { localStorage.setItem('pos_discounts', JSON.stringify(merged)); } catch (e) { /* 無視 */ }
    discSnapshot = discComputeSnapshot(merged);
    return remoteLacks;
}

let discRebroadcastTimer = null;
let discLastRebroadcastAt = 0;
function discScheduleRebroadcast() {
    if (discRebroadcastTimer) return;
    // 同時に何台も送り直さないよう、少しランダムに待つ
    discRebroadcastTimer = setTimeout(() => {
        discRebroadcastTimer = null;
        if (Date.now() - discLastRebroadcastAt < 3000) return;
        discLastRebroadcastAt = Date.now();
        broadcastDiscounts();
    }, 300 + Math.random() * 1500);
}

(function waitForChannelAndSubscribeDiscountSync() {
    if (typeof channel !== 'undefined' && channel) {
        channel.subscribe('discount-sync', (msg) => {
            if (!msg || !msg.data || !Array.isArray(msg.data.discounts)) return;
            // 自分が送ったものが戻ってきただけなら、何もしない（古い内容で上書きして、直前の変更を巻き戻さないため）
            if (msg.own) return;
            const remoteLacks = discMergeRemote(msg.data.discounts, msg.data.deleted);
            // 割引バーコード管理画面が開いている場合は表示も更新する
            if (document.getElementById('discount-tbody')) {
                renderDiscounts();
            }
            if (remoteLacks) discScheduleRebroadcast();
        });
    } else {
        setTimeout(waitForChannelAndSubscribeDiscountSync, 500);
    }
})();

/* =========================================================
   一覧の「現在の状態」をFirebaseに持たせる同期（イベント受信の取りこぼし対策）
   ------------------------------------------
   discount-sync のイベントは、(1) 送った時にオンラインだった端末にしか届かない
   (2) 24時間で消える (3) 受信の順番待ちで取りこぼすことがある、ため、
   「PCだけ、タッチパネルで作った自動化バーコードが届かない」ことが起きていた。
   そこで、pos_sync/{場所}/discounts_state に「いまの一覧＋削除の印」を暗号化して置き、
   どの端末も、つながった時・変更があった時・数分ごとに、それを読んでマージする。
   マージは従来と同じ（新しい方を採用）なので、他端末の分を消すことはない。
   Firebaseのルールは、$code の .write が true なので変更不要。
   ========================================================= */
let discStateRef = null;
let discStateHash = '';
let discStatePushTimer = null;
let discStateBusy = false;

function discStateApi() {
    const p = window.PosSync;
    if (!p || typeof p.isReady !== 'function' || !p.isReady()) return null;
    if (typeof p.getBaseRef !== 'function' || !p.getBaseRef()) return null;
    return p;
}

async function discStatePush() {
    const p = discStateApi();
    if (!p) return;
    try {
        const d = await p.encryptJson({ discounts: discountBarcodes, deleted: discLoadTombstones() });
        await p.getBaseRef().child('discounts_state').set({ d: d, t: firebase.database.ServerValue.TIMESTAMP });
    } catch (e) {
        console.warn('[discount-sync] 一覧の保存に失敗しました:', e && e.message ? e.message : e);
    }
}

function discStateSchedulePush(delay) {
    if (discStatePushTimer) clearTimeout(discStatePushTimer);
    discStatePushTimer = setTimeout(() => { discStatePushTimer = null; discStatePush(); }, delay || 800);
}

async function discStateApply(snap) {
    const p = discStateApi();
    if (!p || discStateBusy) return;
    discStateBusy = true;
    try {
        const v = snap && snap.val ? snap.val() : null;
        if (!v || typeof v.d !== 'string') {
            // まだ状態が無い：自分が持っていれば置く
            if ((discountBarcodes || []).length > 0) discStateSchedulePush(500);
            return;
        }
        const data = await p.decryptJson(v.d);
        if (!data || !Array.isArray(data.discounts)) return;
        const before = JSON.stringify(discountBarcodes);
        const remoteLacks = discMergeRemote(data.discounts, data.deleted || {});
        if (JSON.stringify(discountBarcodes) !== before) {
            try { if (typeof window.haruPosBackupNow === 'function') window.haruPosBackupNow(); } catch (e) { /* 無視 */ }
            if (document.getElementById('discount-tbody')) renderDiscounts();
            try {
                if (typeof renderHomeAutomationBlocksIfVisible === 'function') renderHomeAutomationBlocksIfVisible();
                if (document.getElementById('automation-barcode-list-overlay') && typeof renderAutomationBarcodeListBox === 'function') renderAutomationBarcodeListBox();
            } catch (e) { /* 無視 */ }
        }
        if (remoteLacks) discStateSchedulePush(800); // 相手に足りないものが自分にあれば送り返す
    } catch (e) {
        console.warn('[discount-sync] 一覧の受け取りに失敗しました:', e && e.message ? e.message : e);
    } finally {
        discStateBusy = false;
    }
}

function discStateAttach() {
    const p = discStateApi();
    if (!p) return;
    const hash = p.getPathHash();
    if (discStateRef && discStateHash === hash) return;
    if (discStateRef) { try { discStateRef.off('value'); } catch (e) { /* 無視 */ } }
    discStateHash = hash;
    discStateRef = p.getBaseRef().child('discounts_state');
    discStateRef.on('value', discStateApply, (err) => {
        console.warn('[discount-sync] 一覧の監視でエラー:', err && err.message ? err.message : err);
    });
}

window.addEventListener('pos-sync-ready', () => { setTimeout(discStateAttach, 300); });
setInterval(() => {
    discStateAttach();
    // 念のため数分ごとに、いまの状態を読み直す（監視が止まっていた時の保険）
    const p = discStateApi();
    if (p && discStateRef) discStateRef.once('value').then(discStateApply).catch(() => {});
}, 60000);

// 起動してつながった時：
//  ・自分が持っている一覧を他端末へ送る（マージ方式なので、送っても他端末の分は消えない）
//  ・自分の一覧が空なら、他端末に「全部送って」と頼む（後から参加した端末が受け取れるように）
window.addEventListener('pos-sync-ready', () => {
    setTimeout(() => {
        try {
            if ((discountBarcodes || []).length > 0 || Object.keys(discLoadTombstones()).length > 0) {
                discScheduleRebroadcast();
            } else if (typeof window.requestFullSync === 'function') {
                window.requestFullSync();
            }
        } catch (e) { /* 無視 */ }
    }, 3000);
});

/* =========================================================
   カメラでバーコードを読み取って自動入力する
   （スマホ1台だけで自動化バーコードの登録ができるようにするための機能）
   ========================================================= */
let barcodeCameraStream = null;
let barcodeCameraScanInterval = null;
let barcodeCameraTargetInputId = null;

async function openBarcodeCameraScan(targetInputId) {
    if (typeof playSound === 'function') playSound('click');
    barcodeCameraTargetInputId = targetInputId;

    if (!('BarcodeDetector' in window)) {
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm(
                "お使いのブラウザはカメラでのバーコード読み取りに対応していません。Android版Chromeなど対応ブラウザでお試しいただくか、バーコードを直接入力してください。",
                "この ぶらうざ は かめら での ばーこーど よみとり に たいおう し て い ませ ん。",
                () => {},
                false
            );
        }
        return;
    }

    const modal = document.getElementById('barcode-camera-modal');
    const video = document.getElementById('barcode-camera-video');
    if (!modal || !video) return;

    try {
        barcodeCameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    } catch (err) {
        if (typeof playSound === 'function') playSound('error');
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm("カメラを起動できませんでした。カメラの使用許可設定をご確認ください。", "かめら を きどう でき ませ ん でし た。", () => {}, false);
        }
        return;
    }

    video.srcObject = barcodeCameraStream;
    video.play();
    modal.style.display = 'flex';

    let detector;
    try {
        detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'qr_code', 'itf'] });
    } catch (err) {
        detector = new BarcodeDetector();
    }

    if (barcodeCameraScanInterval) clearInterval(barcodeCameraScanInterval);
    barcodeCameraScanInterval = setInterval(async () => {
        if (!video.videoWidth || video.readyState < 2) return;
        try {
            const barcodes = await detector.detect(video);
            if (barcodes && barcodes.length > 0) {
                const code = barcodes[0].rawValue;
                closeBarcodeCameraScan();
                const targetInput = barcodeCameraTargetInputId ? document.getElementById(barcodeCameraTargetInputId) : null;
                if (targetInput) targetInput.value = code;
                if (typeof playSound === 'function') playSound('success');
                if (typeof speak === 'function') speak("バーコード を よみとり まし た");
            }
        } catch (err) {
            // 検出に失敗した場合は次のフレームを待つ（何もしない）
        }
    }, 350);
}

function closeBarcodeCameraScan() {
    if (barcodeCameraScanInterval) { clearInterval(barcodeCameraScanInterval); barcodeCameraScanInterval = null; }
    if (barcodeCameraStream) {
        barcodeCameraStream.getTracks().forEach(track => track.stop());
        barcodeCameraStream = null;
    }
    const modal = document.getElementById('barcode-camera-modal');
    const video = document.getElementById('barcode-camera-video');
    if (video) video.srcObject = null;
    if (modal) modal.style.display = 'none';
}

/* =========================================================
   レジ画面でのスキャン時 自動適用ロジック
   ========================================================= */

// 割引バーコードがスキャンされたときの入口
// ※ 割引（％/円引き）が設定されているバーコードのみ、同じ会計内での二重適用を防止する。
//   商品自動追加のみのバーコード（例：飲食店のセットメニュー）は、
//   同じ会計内で何度でもスキャンして繰り返し追加できる（同じセットを複数注文する用途のため）。
function applyDiscountBarcode(disc) {
    if (!isDiscountBarcodeInValidPeriod(disc)) {
        if (typeof playSound === 'function') playSound('error');
        if (typeof showCustomConfirm === 'function') {
            const from = formatDiscountBoundary(disc.validFrom) || '指定なし';
            const to = formatDiscountBoundary(disc.validTo) || '指定なし';
            showCustomConfirm(`このクーポンの適用期間外です（適用期間: ${from} 〜 ${to}）。`, "この くーぽん は てきよう きかんがい です。", () => { if (typeof focusJanInput === 'function') focusJanInput(); }, false);
        }
        return;
    }

    if (disc.discount && usedDiscountBarcodesInTransaction.has(disc.barcode)) {
        if (typeof playSound === 'function') playSound('error');
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm("この割引はこのお会計ですでに使用されています。", "この わりびき は もう つかわれ て い ます。", () => { if (typeof focusJanInput === 'function') focusJanInput(); }, false);
        }
        return;
    }

    if (typeof playSound === 'function') playSound('beep');
    if (disc.discount) usedDiscountBarcodesInTransaction.add(disc.barcode);
    if (disc.oneTime) usedOneTimeDiscBarcodesInTransaction.add(disc.barcode);
    processDiscountProducts(disc, 0);
}

// お会計が成立したタイミングで register.js から呼び出す。
// 「使い切りバーコード」として今回使用されたものを一覧から完全に削除するのではなく、
// 「使用済み（アーカイブ）」として残す。
// ------------------------------------------
// 【以前の問題】
// 会計成立と同時に discountBarcodes 配列から完全に削除していたため、直後に
// レジのトラブルやお客様都合で返金・取引取消が発生した場合、すでに登録内容
// （バーコード番号・自動追加される商品・割引内容）が失われており、
// 返金処理や同条件での再会計が非常に困難だった。
// 【対応】
// 削除する代わりに disc.archived=true / disc.archivedAt を付与し、あわせて
// disc.enabled=false にして誤って再スキャンで使われないようにする。
// 一覧画面では通常のバーコードとは別の「使用済み（アーカイブ）」欄に表示し、
// 管理者はそこから内容を確認したり、「復元」して再度使えるようにしたり、
// 不要になれば「完全に削除」することもできる。
function cleanupOneTimeDiscountBarcodes() {
    if (usedOneTimeDiscBarcodesInTransaction.size === 0) return;
    const toArchive = new Set(usedOneTimeDiscBarcodesInTransaction);
    const now = Date.now();
    discountBarcodes.forEach(d => {
        if (toArchive.has(d.barcode)) {
            d.archived = true;
            d.archivedAt = now;
            d.enabled = false; // 誤って再利用されないよう無効化
        }
    });
    saveDiscounts();
    if (document.getElementById('discount-tbody')) renderDiscounts();
    usedOneTimeDiscBarcodesInTransaction.clear();
}

// アーカイブ済み（使用済み）バーコードを、再び使えるように戻す
function restoreDiscountBarcode(index) {
    const disc = discountBarcodes[index];
    if (!disc) return;
    if (typeof showCustomConfirm === 'function') {
        showCustomConfirm(
            `使用済みバーコード「${discDisplayName(disc)}」を復元し、再び使えるようにしますか？`,
            "この バーコード を ふっけん し ます か？",
            (res) => {
                if (!res) return;
                disc.archived = false;
                delete disc.archivedAt;
                disc.enabled = true;
                saveDiscounts();
                if (typeof playSound === 'function') playSound('click');
                renderDiscounts();
                if (typeof speak === 'function') speak("ふっけん し まし た");
            },
            true
        );
    }
}

// アーカイブ済み（使用済み）バーコードを、完全に削除する（通常の削除とは別に用意）
function permanentlyDeleteDiscountBarcode(index) {
    const disc = discountBarcodes[index];
    if (!disc) return;
    if (typeof showCustomConfirm === 'function') {
        showCustomConfirm(
            `使用済みバーコード「${discDisplayName(disc)}」を完全に削除します。この操作は取り消せません。よろしいですか？`,
            "この バーコード を かんぜん に さくじょ し ます か？",
            (res) => {
                if (!res) return;
                discountBarcodes.splice(index, 1);
                saveDiscounts();
                if (typeof playSound === 'function') playSound('click');
                renderDiscounts();
                if (typeof speak === 'function') speak("さくじょ し まし た");
            },
            true
        );
    }
}

// 登録された商品を1件ずつ順番にカートへ追加していく
// （年齢確認が必要な商品がある場合は、確認完了後に続きを処理する）
function processDiscountProducts(disc, idx) {
    const productList = disc.products || [];

    if (idx >= productList.length) {
        applyDiscountValue(disc);
        return;
    }

    const row = productList[idx];
    const prod = (typeof products !== 'undefined') ? products.find(p => p.jan === row.jan) : null;

    if (!prod) {
        // 商品が見つからない場合はスキップして次へ
        processDiscountProducts(disc, idx + 1);
        return;
    }

    const qty = row.qty || 1;
    const needsAgeCheck = prod.ageCheck && typeof ageVerifiedCurrentTransaction !== 'undefined' && !ageVerifiedCurrentTransaction;

    if (needsAgeCheck) {
        // 1点だけ年齢確認フローに乗せ、確認成功／キャンセルのフックで続きを処理する
        pendingDiscountQueue = { disc, idx, remainingQtyForRow: qty - 1 };
        if (typeof checkAndAddToCart === 'function') checkAndAddToCart(prod);
    } else {
        for (let i = 0; i < qty; i++) {
            if (typeof checkAndAddToCart === 'function') checkAndAddToCart(prod);
        }
        processDiscountProducts(disc, idx + 1);
    }
}

// 読み上げる文を作る。タッチパネルの注文（TBL…）は、テーブル番号と注文内容を読む
function discountSpeechText(disc) {
    // 絵文字は「フォークとナイフとお皿」のように読まれるので取り除く
    const label = String(discDisplayName(disc)).replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').trim();
    if (String(disc.barcode).indexOf('TBL') !== 0) return `とくてん バーコード、${label} を てきよう し まし た`;

    const table = label.match(/テーブル\s*(\d+)/);
    const items = (disc.products || []).map(row => {
        const prod = (typeof products !== 'undefined') ? products.find(p => p.jan === row.jan) : null;
        return prod ? `${prod.name}、${row.qty || 1}てん` : '';
    }).filter(Boolean);
    const head = table ? `テーブル ${table[1]} ばん` : 'ごちゅうもん';
    return items.length ? `${head}。ごちゅうもんは、${items.join('。')}、です` : `${head} の ごちゅうもん です`;
}

// 商品追加がすべて終わった後に割引（％/円）を適用する
function applyDiscountValue(disc) {
    if (disc.discount) {
        if (typeof cart === 'undefined' || cart.length === 0) {
            if (typeof playSound === 'function') playSound('error');
            if (typeof showCustomConfirm === 'function') {
                showCustomConfirm("値引き対象の商品がカートにありません。", "ねびき たいしょう の しょうひん が あり ませ ん。", () => { if (typeof focusJanInput === 'function') focusJanInput(); }, false);
            }
            if (typeof speak === 'function') speak(`とくてん バーコード、${discDisplayName(disc)} を てきよう し まし た`);
            if (typeof focusJanInput === 'function') focusJanInput();
            return;
        }

        if (typeof recordCartState === 'function') recordCartState();

        let discountAmount = disc.discount.type === 'percent'
            ? Math.floor(currentTotal * (disc.discount.value / 100))
            : disc.discount.value;

        if (discountAmount > currentTotal) discountAmount = currentTotal;

        if (discountAmount > 0) {
            cart.push({ name: `🏷️ ${discDisplayName(disc)}`, price: -discountAmount, qty: 1, taxRate: 10, genre: '値引き/その他' });
            if (typeof updateReceipt === 'function') updateReceipt();
        }
    }

    if (typeof speak === 'function') speak(discountSpeechText(disc));
    if (typeof focusJanInput === 'function') focusJanInput();
}

// register.js / ui.js の各関数を安全にラップして割引バーコード機能を組み込む
(function hookDiscountScanIntoRegister() {
    // スキャン処理へのフック：割引バーコードなら自動適用、それ以外は従来どおり
    if (typeof fetchAndAddItem === 'function') {
        const originalFetchAndAddItem = fetchAndAddItem;
        window.fetchAndAddItem = async function(code) {
            const disc = discountBarcodes.find(d => d.barcode === code && d.enabled !== false && !d.archived);
            if (disc) {
                applyDiscountBarcode(disc);
                return;
            }
            return originalFetchAndAddItem(code);
        };
    }

    // カートが空になったタイミングで、取引内の割引使用履歴をリセットする
    if (typeof updateReceipt === 'function') {
        const originalUpdateReceipt = updateReceipt;
        window.updateReceipt = function(...args) {
            const result = originalUpdateReceipt.apply(this, args);
            if (typeof cart !== 'undefined' && cart.length === 0) {
                if (usedDiscountBarcodesInTransaction.size > 0) usedDiscountBarcodesInTransaction.clear();
                if (usedOneTimeDiscBarcodesInTransaction.size > 0) usedOneTimeDiscBarcodesInTransaction.clear();
            }
            return result;
        };
    }

    // 年齢確認が成功した後、割引バーコードの残りの処理（残り数量・後続商品・割引適用）を続行する
    if (typeof onAgeCheckSuccess === 'function') {
        const originalOnAgeCheckSuccess = onAgeCheckSuccess;
        window.onAgeCheckSuccess = function(...args) {
            const result = originalOnAgeCheckSuccess.apply(this, args);
            if (pendingDiscountQueue) {
                const { disc, idx, remainingQtyForRow } = pendingDiscountQueue;
                pendingDiscountQueue = null;
                const row = (disc.products || [])[idx];
                const prod = row ? products.find(p => p.jan === row.jan) : null;
                if (prod) {
                    for (let i = 0; i < remainingQtyForRow; i++) {
                        if (typeof checkAndAddToCart === 'function') checkAndAddToCart(prod);
                    }
                }
                processDiscountProducts(disc, idx + 1);
            }
            return result;
        };
    }

    // 年齢確認がキャンセルされた場合は、割引バーコードの残りの処理を中止する
    if (typeof onAgeCheckCancel === 'function') {
        const originalOnAgeCheckCancel = onAgeCheckCancel;
        window.onAgeCheckCancel = function(...args) {
            const result = originalOnAgeCheckCancel.apply(this, args);
            if (pendingDiscountQueue) {
                usedDiscountBarcodesInTransaction.delete(pendingDiscountQueue.disc.barcode);
                pendingDiscountQueue = null;
                if (typeof speak === 'function') speak("ねんれい かくにん が できなかった ため、 とくてん バーコード の のこり の しょり を ちゅうし し まし た");
            }
            return result;
        };
    }
})();

/* =========================================================
   「使い切りバーコードにする」チェックの初期値
   ------------------------------------------
   index.html側のcheckboxはデフォルトで未チェックだが、運用上は
   チェック済みで使うことが多いため、ページを開いた最初の状態
   （まだ何も追加していない状態）でも、あらかじめチェック済みに
   しておく。index.htmlは直接編集せず、ここでJS側から初期値を
   設定するだけにする（追加後のリセット時にtrueへ戻す処理は
   finalizeAddDiscountBarcode側ですでに対応済み）。
   ========================================================= */
(function setDefaultOneTimeCheckboxChecked() {
    function applyDefault() {
        const cb = document.getElementById('new-disc-one-time');
        if (cb && !cb.dataset.oneTimeDefaultApplied) {
            cb.checked = true;
            cb.dataset.oneTimeDefaultApplied = '1';
        }
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', applyDefault);
    } else {
        applyDefault();
    }
})();
