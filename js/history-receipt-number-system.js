// ==========================================
// history-receipt-number-system.js
// お会計履歴・レシートへの「取引番号」付与機能
// ------------------------------------------
// お会計が完了するたびに、連番の「取引番号」（例: R000123）を発行し、
//   ①お会計履歴一覧（#history-tbody）に列として表示
//   ②レシート（画面表示・PNG保存の両方）の下の方に印字
// する。member-number-system.js（会員番号）と同じ考え方・同じ「フック方式」。
//
// 【採番の重複防止（複数端末・オフライン対応）】
// 以前は「全端末共通の連番を、他端末へ知らせて合わせる」方式だったため、
// オフライン中や2台がほぼ同時に会計した時に、同じ番号が発行されていた。
// → 端末ごとに重ならない番号にした。
//   形式: R + 端末コード2文字 + 連番4桁   例) RA30012
//   ・端末コード：この端末だけの2文字（英字を1字以上含む。数字の0・1と、I・Oは使わない）
//   ・連番　　　：この端末で発行した数（端末ごとに数える）
//   ・他の端末と通信しなくても重ならないので、オフラインでも2台同時でも大丈夫。
//   ・端末コードは、この端末だけの保存場所（pos_ で始まらないキー）に持つ。
//     pos_ のキーはバックアップ／同期で他の端末にも配られてしまうため。
//   ・万一、別の端末が同じ端末コードを使っていると履歴から分かった時は、
//     次の発行から、端末コードを自動で変える。
//   ・保存データが消えても、履歴に残っている自分の最大の連番から続きを数える。
//   ・以前の番号（R000123 のような数字6桁）はそのまま残る。
// ==========================================

// 旧方式の共通カウンター（互換のため名前だけ残す。いまは使わない）
const RECEIPT_NO_COUNTER_KEY = 'pos_receipt_no_counter';
const RECEIPT_NO_PREFIX = 'R';
const RECEIPT_NO_DIGITS = 4;

const RECEIPT_DEV_ID_KEY = 'haru_receipt_dev_id';
const RECEIPT_DEV_CODE_KEY = 'haru_receipt_dev_code';
const RECEIPT_DEV_COUNTER_KEY = 'haru_receipt_dev_counter';
const RECEIPT_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RECEIPT_NO_PATTERN = /^R([A-Z2-9]{2})(\d{4,})$/;

function receiptLsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function receiptLsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 無視 */ } }

function readReceiptHistory() {
    try {
        const l = JSON.parse(localStorage.getItem('pos_history') || '[]');
        return Array.isArray(l) ? l : [];
    } catch (e) { return []; }
}

// この端末だけのID（ずっと変わらない）
function getReceiptDevId() {
    let id = receiptLsGet(RECEIPT_DEV_ID_KEY);
    if (!id) {
        id = 'rd_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
        receiptLsSet(RECEIPT_DEV_ID_KEY, id);
    }
    return id;
}

// 「R＋2文字＋連番」の形なら、端末コードと連番を返す（旧番号は null）
function parseReceiptNo(no) {
    const m = RECEIPT_NO_PATTERN.exec(String(no || ''));
    if (!m || !/[A-Z]/.test(m[1])) return null;
    return { code: m[1], seq: parseInt(m[2], 10) || 0 };
}

// 履歴の中で、「別の端末」が使っている端末コードの一覧
function receiptCodesUsedByOthers(list, myId) {
    const set = new Set();
    list.forEach(function (r) {
        if (!r || !r.receiptDev || r.receiptDev === myId) return;
        const p = parseReceiptNo(r.receiptNo);
        if (p) set.add(p.code);
    });
    return set;
}

function newReceiptDevCode(excludeSet) {
    for (let n = 0; n < 200; n++) {
        let code = '';
        const bytes = (window.crypto && window.crypto.getRandomValues) ? window.crypto.getRandomValues(new Uint8Array(2)) : [Math.floor(Math.random() * 256), Math.floor(Math.random() * 256)];
        for (let i = 0; i < 2; i++) code += RECEIPT_CODE_CHARS[bytes[i] & 31];
        if (/[A-Z]/.test(code) && !(excludeSet && excludeSet.has(code))) return code;
    }
    return 'ZZ';
}

function getReceiptDevCode() {
    let code = receiptLsGet(RECEIPT_DEV_CODE_KEY);
    if (!(code && /^[A-Z2-9]{2}$/.test(code) && /[A-Z]/.test(code))) {
        code = newReceiptDevCode(receiptCodesUsedByOthers(readReceiptHistory(), getReceiptDevId()));
        receiptLsSet(RECEIPT_DEV_CODE_KEY, code);
        receiptLsSet(RECEIPT_DEV_COUNTER_KEY, '0');
    }
    return code;
}

// この端末の連番（互換のため、この名前のまま）
function getReceiptNoCounter() {
    return parseInt(receiptLsGet(RECEIPT_DEV_COUNTER_KEY), 10) || 0;
}

// 連番は増える方向にしか動かさない（互換のため残している）
function setReceiptNoCounter(value) {
    if (value > getReceiptNoCounter()) receiptLsSet(RECEIPT_DEV_COUNTER_KEY, String(value));
}

function formatReceiptNo(n, code) {
    return RECEIPT_NO_PREFIX + (code || getReceiptDevCode()) + String(n).padStart(RECEIPT_NO_DIGITS, '0');
}

// 履歴に残っている「この端末が発行した」番号の最大の連番
function maxOwnReceiptSeq(list, code, myId) {
    let max = 0;
    list.forEach(function (r) {
        if (!r || r.receiptDev !== myId) return;
        const p = parseReceiptNo(r.receiptNo);
        if (p && p.code === code && p.seq > max) max = p.seq;
    });
    return max;
}

// 新しい取引番号を1つ発行する（他の端末とは通信しない）
function issueNewReceiptNo() {
    const list = readReceiptHistory();
    const myId = getReceiptDevId();
    let code = getReceiptDevCode();

    // 別の端末が同じ端末コードを使っていたら、自分のコードを変える
    const others = receiptCodesUsedByOthers(list, myId);
    if (others.has(code)) {
        code = newReceiptDevCode(others);
        receiptLsSet(RECEIPT_DEV_CODE_KEY, code);
        receiptLsSet(RECEIPT_DEV_COUNTER_KEY, '0');
    }

    const next = Math.max(getReceiptNoCounter(), maxOwnReceiptSeq(list, code, myId)) + 1;
    receiptLsSet(RECEIPT_DEV_COUNTER_KEY, String(next));
    return formatReceiptNo(next, code);
}

// 履歴レコードに、取引番号と「発行した端末」の印を付ける
function assignReceiptNoTo(rec) {
    rec.receiptNo = issueNewReceiptNo();
    rec.receiptDev = getReceiptDevId();
}

// 旧方式の同期の呼び出しが残っていても困らないように、何もしない形で残す
function broadcastReceiptNoCounter() { /* 端末ごとの番号になったため、他端末へ知らせる必要はない */ }

/* =========================================================
   フック①：お会計完了時に、その場でできた履歴レコードへ採番する
   ------------------------------------------
   completeTransaction() は関数内部でレコードを作って直接
   localStorage(pos_history) に保存しているため割り込めない。
   そこで checkout-demographics.js と同じ「保存前後で件数が
   増えていたら、先頭（今回のレコード）に追記する」方式をとる。
   ========================================================= */
(function hookReceiptNoIntoCompleteTransaction() {
    function tryHook() {
        if (typeof window.completeTransaction !== 'function') {
            setTimeout(tryHook, 300);
            return;
        }
        const original = window.completeTransaction;
        window.completeTransaction = async function (...args) {
            const beforeList = JSON.parse(localStorage.getItem('pos_history') || '[]');
            const beforeCount = beforeList.length;

            const result = await original.apply(this, args);

            try {
                const afterList = JSON.parse(localStorage.getItem('pos_history') || '[]');
                if (afterList.length > beforeCount && !afterList[0].receiptNo) {
                    assignReceiptNoTo(afterList[0]);
                    localStorage.setItem('pos_history', JSON.stringify(afterList));
                    if (typeof window.haruPosBackupNow === 'function') window.haruPosBackupNow();
                }
            } catch (e) {
                console.warn('取引番号の付与に失敗しました:', e);
            }

            return result;
        };
    }
    tryHook();
})();

/* =========================================================
   フック②：レシート（画面表示・PNG保存の両方の元になるDOM）の
   下の方に取引番号を印字する
   ------------------------------------------
   generateReceiptHTML() は毎回 content.innerHTML を丸ごと
   作り直すため、実行後にDOM側から1行追加で差し込む。
   フック①の採番が（ごく僅かなタイミング差で）まだ終わっていない
   場合に備え、ここでも「なければその場で採番する」保険をかけている。
   ========================================================= */
(function hookReceiptNoIntoReceipt() {
    function tryHook() {
        if (typeof window.generateReceiptHTML !== 'function') {
            setTimeout(tryHook, 300);
            return;
        }
        const original = window.generateReceiptHTML;
        window.generateReceiptHTML = function (...args) {
            const result = original.apply(this, args);
            appendReceiptNoToReceipt();
            return result;
        };
    }
    tryHook();
})();

function appendReceiptNoToReceipt() {
    const content = document.getElementById('print-receipt-content');
    if (!content) return;

    let historyList = [];
    try { historyList = JSON.parse(localStorage.getItem('pos_history') || '[]'); } catch (e) { return; }
    if (historyList.length === 0) return;

    // 直近の取引（今回発行したレシート）に採番されていなければ、表示直前の保険としてその場で採番する
    if (!historyList[0].receiptNo) {
        assignReceiptNoTo(historyList[0]);
        localStorage.setItem('pos_history', JSON.stringify(historyList));
        if (typeof window.haruPosBackupNow === 'function') window.haruPosBackupNow();
    }

    const div = document.createElement('div');
    div.id = 'receipt-no-row';
    div.style.cssText = 'text-align:center; font-size:12px; color:#555; margin-top:10px;';
    div.innerText = `取引番号: ${historyList[0].receiptNo}`;
    content.appendChild(div);
}

/* =========================================================
   フック③：お会計履歴一覧（#history-tbody）に「取引番号」列を追加する
   ------------------------------------------
   member-number-system.js の会員一覧への列追加と同じ方式。
   renderHistory()はtbodyの中身を1から作り直す関数のため、
   実行後にDOM側から1列（先頭）を追加で差し込む。
   ========================================================= */
(function hookReceiptNoIntoRenderHistory() {
    function tryHook() {
        if (typeof window.renderHistory !== 'function') {
            setTimeout(tryHook, 300);
            return;
        }
        const originalRenderHistory = window.renderHistory;
        window.renderHistory = function (...args) {
            const result = originalRenderHistory.apply(this, args);
            injectReceiptNoColumn();
            return result;
        };
    }
    tryHook();
})();

function injectReceiptNoColumn() {
    const tbody = document.getElementById('history-tbody');
    if (!tbody) return;
    let historyList = [];
    try { historyList = JSON.parse(localStorage.getItem('pos_history') || '[]'); } catch (e) { return; }

    // ヘッダーに「取引番号」列が無ければ、選択列の直後に追加する
    const table = tbody.closest('table');
    const headerRow = table ? table.querySelector('thead tr') : null;
    if (headerRow && !headerRow.querySelector('.receipt-no-header')) {
        const th = document.createElement('th');
        th.className = 'receipt-no-header';
        th.innerText = '取引番号';
        const selectHeader = headerRow.querySelector('.history-select-col');
        if (selectHeader && selectHeader.nextSibling) {
            headerRow.insertBefore(th, selectHeader.nextSibling);
        } else {
            headerRow.insertBefore(th, headerRow.firstChild);
        }
    }

    Array.from(tbody.children).forEach((tr, i) => {
        if (tr.querySelector('td[colspan]')) return; // プレースホルダー行はスキップ
        if (tr.querySelector('.receipt-no-cell')) return; // すでに追加済み
        const rec = historyList[i];
        if (!rec) return;
        const td = document.createElement('td');
        td.className = 'receipt-no-cell';
        td.style.cssText = 'font-family:monospace; font-weight:bold; color:#0277bd; white-space:nowrap;';
        td.innerText = rec.receiptNo || '(未採番)';
        // 選択チェックボックスの列（1列目）の直後に挿入
        const firstCell = tr.children[0];
        if (firstCell && firstCell.nextSibling) {
            tr.insertBefore(td, firstCell.nextSibling);
        } else {
            tr.insertBefore(td, tr.firstChild);
        }
    });
}

/* =========================================================
   フック④：バックアップ（ローカルファイル／Google Drive）にも
   削除記録（tombstone）を含める（取引番号は端末ごとの方式になったため、カウンターは含めない）
   ------------------------------------------
   auth-system.js の buildAllDataObject() / applyImportedDataObject() は
   直接編集せず、既存の member-number-system.js と同じ考え方で、
   会員番号カウンターと同様にこちらも追加項目として乗せる。
   ========================================================= */
(function hookReceiptNoIntoBackup() {
    function tryHook() {
        if (typeof window.buildAllDataObject !== 'function' || typeof window.applyImportedDataObject !== 'function') {
            setTimeout(tryHook, 300);
            return;
        }

        const originalBuild = window.buildAllDataObject;
        window.buildAllDataObject = function (...args) {
            const result = originalBuild.apply(this, args);
            result.deletedHistory = JSON.parse(localStorage.getItem('pos_deleted_history') || '[]');
            return result;
        };

        const originalApply = window.applyImportedDataObject;
        window.applyImportedDataObject = function (dataObj, options) {
            const result = originalApply.apply(this, [dataObj, options]);
            if (dataObj && Array.isArray(dataObj.deletedHistory)) {
                localStorage.setItem('pos_deleted_history', JSON.stringify(dataObj.deletedHistory));
            }
            return result;
        };
    }
    tryHook();
})();
