// ==========================================
// ハイテク音声レジスター - 認証・タイムカード・データ移行・履歴用JavaScript
// ==========================================

// 現在履歴を見ている人（'manager' または 担当者名）
let currentHistoryViewer = null;

// ------------------------------------------
// 店長認証 & 共通分岐
// ------------------------------------------

// 店長認証済みかどうかの判定。
// 【注意】実際には bundle.js 側でこの関数が上書きされ、sessionStorage の認証フラグと
// 認証した時刻で判定している（オフライン時は未認証扱い）。開発者ツールで値を書き換えられる人には
// 回避されるので、これだけで安全とは考えないこと。
function isManagerAuthorized() {
    const hasLocalFlag = (typeof managerAuthDone !== 'undefined' && managerAuthDone) || sessionStorage.getItem('pos_manager_auth') === 'true';
    if (!hasLocalFlag) return false;

    // firebase-manager-auth.js が読み込まれていない等、Firebase未対応環境では
    // 従来通りローカルフラグのみで判定する（後方互換のためのフォールバック）
    if (typeof firebase === 'undefined' || typeof firebase.auth !== 'function') return hasLocalFlag;

    const user = firebase.auth().currentUser;
    return !!user && user.isAnonymous === false;
}

function updateManagerButtonState() {
    const lockBtn = document.getElementById('manager-lock-btn');
    if (!lockBtn) return;

    if (typeof managerAuthDone !== 'undefined' && managerAuthDone) {
        lockBtn.innerText = '店長ロック';
    } else {
        lockBtn.innerText = '店長認証';
    }
}

function handleManagerBtnClick() {
    if (typeof managerAuthDone !== 'undefined' && managerAuthDone) {
        lockManagerAuth();
    } else {
        requestManagerAuth('home');
    }
}

// 画面移動をせず、読み上げもせずに、店長ロックの状態だけをかける
function lockManagerSilently() {
    if (typeof managerAuthDone !== 'undefined') managerAuthDone = false;
    sessionStorage.removeItem('pos_manager_auth');
    sessionStorage.removeItem('pos_manager_auth_time');
    updateManagerButtonState();
    const apiSettings = document.getElementById('api-settings-container');
    if (apiSettings) apiSettings.style.display = 'none';
}

function requestManagerAuth(target = 'customer') {
    // 顧客情報は、開くたびに先に店長ロックをかけ直し、必ず店長認証をしてから画面を出す
    if (target === 'customer') lockManagerSilently();
    if (typeof managerAuthTarget !== 'undefined') {
        managerAuthTarget = target;
    }
    if (typeof playSound === 'function') playSound('click');

    if (typeof managerAuthDone !== 'undefined' && managerAuthDone) {
        const modal = document.getElementById('manager-auth-modal');
        if (modal) modal.style.display = 'flex';
        setTimeout(() => {
            if (modal) modal.style.display = 'none';
            openManagerAuthTarget(target);
        }, 100);
        return;
    }

    const input = document.getElementById('manager-auth-input');
    const err = document.getElementById('manager-auth-error');
    const modal = document.getElementById('manager-auth-modal');

    if (input) input.value = '';
    if (err) err.style.display = 'none';
    if (modal) modal.style.display = 'flex';
    if (input) input.focus();
    if (typeof speak === 'function') speak("てんちょう にんしょう");
}

function closeManagerAuth() {
    if (typeof playSound === 'function') playSound('click');
    const modal = document.getElementById('manager-auth-modal');
    if (modal) modal.style.display = 'none';
}

function verifyManagerAuth() {
    const inputEl = document.getElementById('manager-auth-input');
    if (!inputEl) return;
    const val = inputEl.value.normalize('NFKC').trim(); // 全角の数字も半角にそろえる

    const managerClerk = typeof clerks !== 'undefined' ? clerks.find(c => c.name === '店長') : null;
    const isMatch = (managerClerk && managerClerk.barcode && managerClerk.barcode === val) || 
                    (typeof clerks !== 'undefined' && clerks.some(c => c.barcode === val && (c.name === '店長' || c.name.includes('店長'))));

    if (isMatch && val !== "") {
        if (typeof playSound === 'function') playSound('success');
        closeManagerAuth();
        if (typeof managerAuthDone !== 'undefined') managerAuthDone = true;
        sessionStorage.setItem('pos_manager_auth', 'true');
        sessionStorage.setItem('pos_manager_auth_time', Date.now().toString());
        
        updateManagerButtonState();
        const apiSettings = document.getElementById('api-settings-container');
        if (apiSettings) apiSettings.style.display = 'block';

        openManagerAuthTarget(typeof managerAuthTarget !== 'undefined' ? managerAuthTarget : 'home');
        if (typeof speak === 'function') speak("てんちょう にんしょう せいこう し まし た");
    } else {
        if (typeof playSound === 'function') playSound('error');
        const err = document.getElementById('manager-auth-error');
        if (err) err.style.display = 'block';
        if (typeof speak === 'function') speak("にんしょう しっぱい し まし た");
        inputEl.focus();
    }
}

function lockManagerAuth() {
    if (typeof playSound === 'function') playSound('click');
    if (typeof managerAuthDone !== 'undefined') managerAuthDone = false;
    sessionStorage.removeItem('pos_manager_auth');
    sessionStorage.removeItem('pos_manager_auth_time');

    updateManagerButtonState();
    const apiSettings = document.getElementById('api-settings-container');
    if (apiSettings) apiSettings.style.display = 'none';

    if (typeof goHome === 'function') {
        goHome();
    }
    if (typeof playSound === 'function') playSound('success');
    if (typeof speak === 'function') speak("てんちょう ロック を かけ まし た");
}

// ------------------------------------------
// 店長ロックの自動タイムアウト（認証してから5分で、認証状態を保持していないよう
// 一定時間で自動的にロックし直す）
// ------------------------------------------
const MANAGER_AUTH_TIMEOUT_MS = 5 * 60 * 1000; // 認証してから5分

function checkManagerAuthExpiry() {
    if (typeof managerAuthDone === 'undefined' || !managerAuthDone) return;
    const grantedAt = parseInt(sessionStorage.getItem('pos_manager_auth_time') || '0', 10);
    if (!grantedAt || (Date.now() - grantedAt) > MANAGER_AUTH_TIMEOUT_MS) {
        managerAuthDone = false;
        sessionStorage.removeItem('pos_manager_auth');
        sessionStorage.removeItem('pos_manager_auth_time');
        updateManagerButtonState();
        const apiSettings = document.getElementById('api-settings-container');
        if (apiSettings) apiSettings.style.display = 'none';
        if (typeof speak === 'function') speak("じかん が たった ため、 てんちょう ロック が じどう で かかり まし た");
    }
}

document.addEventListener('DOMContentLoaded', () => {
    checkManagerAuthExpiry(); // リロード直後、すでに期限切れの場合は即座にロックする
    setInterval(checkManagerAuthExpiry, 5 * 1000);
});

function openManagerAuthTarget(target) {
    if (typeof showScreen === 'function') {
        if (target === 'product') {
            showScreen('product-screen');
        } else if (target === 'migration') {
            showScreen('migration-screen');
        } else if (target === 'customer') {
            // 認証を通った直後だけ、顧客情報の画面を開ける（screen-hash-navigation.js 側のガードと対）
            window.__customerMgmtAuthorized = true;
            showScreen('customer-mgmt-screen');
        } else if (target === 'timecard-edit') {
            // 画面はタイムカードのまま、修正画面を重ねて開く
            renderTimecardTable();
            openTimecardEditModal();
        } else if (target === 'history') {
            currentHistoryViewer = 'manager'; // 前に見た担当者の絞り込みを残さない
            showScreen('history-screen');
            renderHistory();
        } else if (target === 'discount') {
            showScreen('discount-screen');
            if (typeof renderDiscounts === 'function') renderDiscounts();
        } else if (target === 'refund-start') {
            // 返金：お金を返す前の店長認証。成功したら「〇〇円を返してください」を表示する
            if (typeof showRefundCompletePopup === 'function') showRefundCompletePopup();
        } else if (target === 'refund-delete') {
            // 返金時のお会計履歴削除：店長認証成功後にそのまま削除を実行する
            // （画面遷移は行わない。返金モーダルはそのまま維持する）
            if (typeof finalizeRefundDeletion === 'function') finalizeRefundDeletion();
        } else if (target === 'close-business-with-diff') {
            // 過不足がある状態での業務終了：店長認証成功後にそのまま終了処理を継続する
            // （画面遷移は行わない。sales-mgmt.js側の確認モーダルにそのまま続く）
            if (typeof finalizeCloseBusinessWithDiscrepancy === 'function') finalizeCloseBusinessWithDiscrepancy();
        } else {
            showScreen('home-screen');
        }
    }
}

// ------------------------------------------
// 履歴閲覧の認証モーダル
// ------------------------------------------
function requestHistoryAuth() {
    if (typeof playSound === 'function') playSound('click');
    const input = document.getElementById('history-auth-input');
    if (input) {
        input.value = '';
        input.removeEventListener('keydown', historyAuthKeydownHandler);
        input.addEventListener('keydown', historyAuthKeydownHandler);
    }
    const errorMsg = document.getElementById('history-auth-error');
    if (errorMsg) errorMsg.style.display = 'none';
    
    const modal = document.getElementById('history-auth-modal');
    if (modal) modal.style.display = 'flex';
    
    if (input) input.focus();
    if (typeof speak === 'function') speak("ばーこーど を にゅうりょく し て ください");
}

function historyAuthKeydownHandler(e) {
    if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        verifyHistoryAuth();
    }
}

function closeHistoryAuth() {
    if (typeof playSound === 'function') playSound('click');
    const modal = document.getElementById('history-auth-modal');
    if (modal) modal.style.display = 'none';
}

function verifyHistoryAuth() {
    const inputEl = document.getElementById('history-auth-input');
    if (!inputEl) return;
    const val = inputEl.value.normalize('NFKC').trim(); // 全角の数字も半角にそろえる
    
    if (!val) {
        if (typeof playSound === 'function') playSound('error');
        return;
    }

    const matchedClerk = typeof clerks !== 'undefined' ? clerks.find(c => String(c.barcode).normalize('NFKC') === val) : null;

    if (matchedClerk) {
        if (typeof playSound === 'function') playSound('success');
        closeHistoryAuth();

        if (matchedClerk.name === '店長' || matchedClerk.name.includes('店長')) {
            currentHistoryViewer = 'manager';
        } else {
            currentHistoryViewer = matchedClerk.name;
        }

        sessionStorage.setItem('pos_history_auth', 'true');

        if (typeof showScreen === 'function') showScreen('history-screen');
        renderHistory();
        if (typeof speak === 'function') speak("りれき を ひょうじ し ます");
    } else {
        if (typeof playSound === 'function') playSound('error');
        const errorMsg = document.getElementById('history-auth-error');
        if (errorMsg) errorMsg.style.display = 'block';
        if (typeof speak === 'function') speak("にんしょう しっぱい");
        inputEl.focus();
    }
}

// ------------------------------------------
// タイムカード機能
// ------------------------------------------
function openTimecardScreen() {
    if (typeof playSound === 'function') playSound('click');
    if (typeof showScreen === 'function') showScreen('timecard-screen');
    pruneExpiredTimecards();
    renderTimecardTable();
    const input = document.getElementById('tc-barcode-input');
    if (input) {
        input.value = '';
        input.focus();
    }
    if (typeof speak === 'function') speak("たいむかーど かんり");
}

function getTimecardData() {
    return JSON.parse(localStorage.getItem('pos_timecard')) || [];
}

function saveTimecardData(data) {
    localStorage.setItem('pos_timecard', JSON.stringify(data));
}

// タイムカード記録の保存期間（労働基準法上の記録保存義務に合わせて5年）。
// この期間より古い記録は、読み込み・打刻のたびに自動的に間引かれる。
const TIMECARD_RETENTION_MS = 5 * 365 * 24 * 60 * 60 * 1000;

// 「date」（例: "2026/8/23"）を安全にDateへ変換する（変換できなければnull）
function parseTimecardRecordDate(rec) {
    if (!rec || !rec.date) return null;
    const d = new Date(rec.date);
    return isNaN(d.getTime()) ? null : d;
}

// 保存期間を過ぎた記録を取り除く。間引きが発生した場合のみ保存し直す。
function pruneExpiredTimecards() {
    const records = getTimecardData();
    const cutoff = Date.now() - TIMECARD_RETENTION_MS;

    const kept = records.filter(rec => {
        const d = parseTimecardRecordDate(rec);
        // 日付が読み取れない古い形式の記録は、念のため残す（誤って消さないため）
        if (!d) return true;
        return d.getTime() >= cutoff;
    });

    if (kept.length !== records.length) {
        saveTimecardData(kept);
    }
    return kept;
}

function handleTimecardStamp(type = null) {
    const input = document.getElementById('tc-barcode-input');
    if (!input) return;
    const barcode = input.value.normalize('NFKC').trim();
    const msgEl = document.getElementById('tc-status-msg');

    if (!barcode) {
        if (typeof playSound === 'function') playSound('error');
        if (msgEl) {
            msgEl.style.color = 'red';
            msgEl.innerText = "バーコードを入力してください。";
        }
        return;
    }

    const matchedClerk = typeof clerks !== 'undefined' ? clerks.find(c => String(c.barcode).normalize('NFKC') === barcode) : null;
    if (!matchedClerk) {
        if (typeof playSound === 'function') playSound('error');
        if (msgEl) {
            msgEl.style.color = 'red';
            msgEl.innerText = "該当する担当者が見つかりません。";
        }
        if (typeof speak === 'function') speak("たんとうしゃ が みつかり ませ ん");
        return;
    }

    const now = new Date();
    const todayStr = now.toLocaleDateString('ja-JP');
    const timeStr = now.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });

    let records = pruneExpiredTimecards();
    // 日付をまたぐ勤務はその続きに、退勤後の出勤は2回目の勤務にする
    const picked = haruPickShift(records, matchedClerk.name, now, type);
    let record = picked.record;

    if (!record) {
        record = {
            id: Date.now(),
            date: todayStr,
            clerkName: matchedClerk.name,
            clockIn: null,
            breakStart: null,
            breakEnd: null,
            clockOut: null
        };
        if (picked.shift > 1) record.shift = picked.shift;
        records.unshift(record);
    }

    if (!type) {
        if (!record.clockIn) type = 'clockIn';
        else if (record.clockIn && !record.breakStart && !record.clockOut) type = 'breakStart';
        else if (record.breakStart && !record.breakEnd) type = 'breakEnd';
        else type = 'clockOut';
    }

    // すでに記録がある打刻は上書きしない。店長認証のうえで、今の時刻を入れた修正画面を開く
    if (record[type]) {
        if (typeof playSound === 'function') playSound('error');
        if (msgEl) {
            msgEl.style.color = 'red';
            msgEl.innerText = "すでに記録されています。再記録するには店長認証が必要です。";
        }
        input.value = '';
        requestTimecardEdit({ date: record.date, clerkName: record.clerkName, shift: record.shift, field: type, time: timeStr });
        return;
    }

    let actionLabel = "";
    if (type === 'clockIn') {
        record.clockIn = timeStr;
        actionLabel = "出勤";
    } else if (type === 'breakStart') {
        record.breakStart = timeStr;
        actionLabel = "休憩開始";
    } else if (type === 'breakEnd') {
        record.breakEnd = timeStr;
        actionLabel = "休憩終了";
    } else if (type === 'clockOut') {
        record.clockOut = timeStr;
        actionLabel = "退勤";
    }

    saveTimecardData(records);
    if (typeof playSound === 'function') playSound('success');

    if (msgEl) {
        msgEl.style.color = 'green';
        msgEl.innerText = `${matchedClerk.name} 様: ${actionLabel} (${timeStr}) を記録しました。`;
    }

    const speakName = matchedClerk.kana ? matchedClerk.kana : matchedClerk.name;
    if (typeof speak === 'function') speak(`${speakName} さん ${actionLabel} を きろく し まし た`);
    
    input.value = '';
    input.focus();
    renderTimecardTable();
}

function calculateWorkDuration(rec) {
    if (!rec.clockIn || !rec.clockOut) return '-';
    try {
        const parseTime = (timeStr) => {
            const [h, m] = timeStr.split(':').map(Number);
            return h * 60 + m;
        };
        let start = parseTime(rec.clockIn);
        let end = parseTime(rec.clockOut);
        if (end < start) end += 24 * 60;

        let breakDiff = 0;
        if (rec.breakStart && rec.breakEnd) {
            let bStart = parseTime(rec.breakStart);
            let bEnd = parseTime(rec.breakEnd);
            if (bEnd < bStart) bEnd += 24 * 60;
            breakDiff = bEnd - bStart;
        }

        let totalMinutes = (end - start) - breakDiff;
        if (totalMinutes < 0) totalMinutes = 0;

        const hours = Math.floor(totalMinutes / 60);
        const mins = totalMinutes % 60;
        return `${hours}時間${mins}分`;
    } catch (e) {
        return '-';
    }
}

// スマホで列がつぶれて文字が重ならないように、表は内容の幅にして横スクロールにする
function ensureTimecardMobileStyle(tbody) {
    const table = tbody.closest('table');
    if (!table || !table.parentElement) return;
    table.classList.add('tc-fit-table');
    table.parentElement.classList.add('tc-fit-wrap');
    if (document.getElementById('tc-fit-style')) return;
    const style = document.createElement('style');
    style.id = 'tc-fit-style';
    style.textContent = `
@media (max-width: 900px), (max-height: 500px) {
    .tc-fit-wrap { overflow-x: auto !important; max-width: 100% !important; min-width: 0 !important; -webkit-overflow-scrolling: touch; }
    table.tc-fit-table { table-layout: auto !important; width: max-content !important; min-width: 100% !important; }
    table.tc-fit-table th, table.tc-fit-table td { white-space: nowrap !important; width: auto !important; min-width: 0 !important; max-width: none !important; padding: 8px 10px !important; font-size: 14px !important; }
}`;
    document.head.appendChild(style);
}

function renderTimecardTable() {
    const tbody = document.getElementById('timecard-tbody');
    if (!tbody) return;
    ensureTimecardMobileStyle(tbody);
    tbody.innerHTML = '';

    const records = pruneExpiredTimecards();
    const isManager = isManagerAuthorized();

    const clearBtn = document.getElementById('timecard-clear-btn');
    if (clearBtn) clearBtn.style.display = isManager ? 'inline-block' : 'none';

    if (records.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;">タイムカードの記録がありません</td></tr>';
        return;
    }

    records.forEach((rec) => {
        const tr = document.createElement('tr');
        const duration = calculateWorkDuration(rec);
        tr.innerHTML = `
            <td>${rec.date}</td>
            <td><b>${rec.clerkName}</b></td>
            <td>${rec.clockIn || '-'}</td>
            <td>${rec.breakStart || '-'}</td>
            <td>${rec.breakEnd || '-'}</td>
            <td>${rec.clockOut || '-'}</td>
            <td style="font-weight:bold; color:#0066cc;">${duration}</td>
            <td><button type="button" class="tc-edit-btn">✏️ 修正</button>${rec.editedAt ? '<div class="tc-edited">修正済み</div>' : ''}</td>
        `;
        tr.querySelector('.tc-edit-btn').addEventListener('click', () => requestTimecardEdit({ date: rec.date, clerkName: rec.clerkName, shift: rec.shift }));
        tbody.appendChild(tr);
    });
}

// ------------------------------------------
// タイムカードの後からの修正・再記録（店長認証が必要）
// ------------------------------------------
const TIMECARD_FIELDS = [['clockIn', '出勤'], ['breakStart', '休憩開始'], ['breakEnd', '休憩終了'], ['clockOut', '退勤']];
let pendingTimecardEdit = null;

// req: { date, clerkName, field, time }（新しい日の追加は {}）
function requestTimecardEdit(req) {
    pendingTimecardEdit = req || {};
    if (isManagerAuthorized()) {
        openTimecardEditModal();
    } else {
        requestManagerAuth('timecard-edit');
    }
}

function closeTimecardEditModal() {
    const modal = document.getElementById('timecard-edit-modal');
    if (modal) modal.remove();
    pendingTimecardEdit = null;
}

function openTimecardEditModal() {
    const req = pendingTimecardEdit;
    if (!req || !isManagerAuthorized()) return;
    const old = document.getElementById('timecard-edit-modal');
    if (old) old.remove();

    const rec = getTimecardData().find(r => r.date === req.date && r.clerkName === req.clerkName && (r.shift || 1) === (req.shift || 1)) || null;
    const isNew = !rec;

    const modal = document.createElement('div');
    modal.id = 'timecard-edit-modal';
    modal.className = 'modal-overlay';
    modal.innerHTML =
        '<div class="modal-box medium tc-edit-box">' +
        '<h3 class="modal-title navy">' + (isNew ? 'タイムカードの追加' : 'タイムカードの修正') + '</h3>' +
        '<label class="tc-edit-row"><span>日付</span><input type="date" id="tc-edit-date"></label>' +
        '<label class="tc-edit-row"><span>担当者</span><select id="tc-edit-clerk"></select></label>' +
        TIMECARD_FIELDS.map(([key, label]) =>
            '<label class="tc-edit-row"><span>' + label + '</span><input type="time" id="tc-edit-' + key + '"></label>').join('') +
        '<div id="tc-edit-error" class="tc-edit-error"></div>' +
        '<div class="modal-btn-group">' +
        '<button type="button" class="modal-btn cancel" id="tc-edit-cancel">キャンセル</button> ' +
        '<button type="button" class="modal-btn primary" id="tc-edit-save">保存する</button>' +
        '</div></div>';
    document.body.appendChild(modal);
    modal.style.display = 'flex';

    const dateEl = document.getElementById('tc-edit-date');
    const clerkEl = document.getElementById('tc-edit-clerk');
    const pad = n => String(n).padStart(2, '0');
    const toInput = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    const day = (!isNew && parseTimecardRecordDate(rec)) || new Date();
    dateEl.value = toInput(day);
    dateEl.max = toInput(new Date());

    const names = (typeof clerks !== 'undefined' ? clerks : []).map(c => c.name);
    if (!isNew && names.indexOf(rec.clerkName) < 0) names.push(rec.clerkName);
    names.forEach(name => {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        clerkEl.appendChild(opt);
    });
    if (!isNew) {
        clerkEl.value = rec.clerkName;
        dateEl.disabled = true;
        clerkEl.disabled = true;
        TIMECARD_FIELDS.forEach(([key]) => { document.getElementById('tc-edit-' + key).value = rec[key] || ''; });
    }
    if (req.field && req.time) document.getElementById('tc-edit-' + req.field).value = req.time;

    document.getElementById('tc-edit-cancel').onclick = closeTimecardEditModal;
    document.getElementById('tc-edit-save').onclick = () => saveTimecardEdit(rec);
}

function saveTimecardEdit(original) {
    const errorEl = document.getElementById('tc-edit-error');
    const fail = text => {
        if (typeof playSound === 'function') playSound('error');
        errorEl.innerText = text;
    };
    // 画面を開いたまま時間が経って、店長ロックがかかった場合は保存しない
    if (!isManagerAuthorized()) return fail("店長認証が切れました。いったん閉じて、もう一度認証してください。");

    const v = {};
    TIMECARD_FIELDS.forEach(([key]) => { v[key] = document.getElementById('tc-edit-' + key).value || null; });
    if (!v.clockIn) return fail("出勤の時刻を入力してください。");
    if (v.breakEnd && !v.breakStart) return fail("休憩開始の時刻を入力してください。");

    let date, clerkName;
    if (original) {
        date = original.date;
        clerkName = original.clerkName;
    } else {
        const parts = document.getElementById('tc-edit-date').value.split('-').map(Number);
        clerkName = document.getElementById('tc-edit-clerk').value;
        if (parts.length !== 3 || !clerkName) return fail("日付と担当者を選んでください。");
        const d = new Date(parts[0], parts[1] - 1, parts[2]);
        if (d.getTime() > Date.now()) return fail("未来の日付は記録できません。");
        date = d.toLocaleDateString('ja-JP');
    }

    const records = getTimecardData();
    const shift = (original && original.shift) || 1;
    let record = records.find(r => r.date === date && r.clerkName === clerkName && (r.shift || 1) === shift);
    if (!original && record) return fail("その日の記録はすでにあります。一覧の「修正」から直してください。");
    if (!record) {
        record = { id: Date.now(), date: date, clerkName: clerkName };
        if (shift > 1) record.shift = shift;
        records.unshift(record);
        records.sort((a, b) => (new Date(b.date).getTime() || 0) - (new Date(a.date).getTime() || 0));
    }
    TIMECARD_FIELDS.forEach(([key]) => { record[key] = v[key]; });
    record.editedAt = Date.now();

    saveTimecardData(records);
    closeTimecardEditModal();
    renderTimecardTable();
    const msgEl = document.getElementById('tc-status-msg');
    if (msgEl) {
        msgEl.style.color = 'green';
        msgEl.innerText = `${clerkName} 様: ${date} の記録を保存しました。`;
    }
    if (typeof playSound === 'function') playSound('success');
}

function clearAllTimecards() {
    if (!isManagerAuthorized()) {
        if (typeof playSound === 'function') playSound('error');
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm("全タイムカードの削除は店長のみ可能です。", "てんちょう のみ かのう です。", () => {}, true);
        } else {
            alert("全タイムカードの削除は店長のみ可能です。");
        }
        return;
    }

    if (typeof showCustomConfirm === 'function') {
        showCustomConfirm("すべてのタイムカード記録を完全に削除しますか？", "すべての きろく を さくじょ し ます か？", (res) => {
            if (!res) return;
            localStorage.removeItem('pos_timecard');
            if (typeof playSound === 'function') playSound('click');
            renderTimecardTable();
            if (typeof speak === 'function') speak("すべての きろく を さくじょ し まし た");
        }, true);
    }
}

function exportTimecardXlsx() {
    try {
        if (typeof playSound === 'function') playSound('click');
        const records = getTimecardData();
        if (records.length === 0) {
            if (typeof showCustomConfirm === 'function') {
                showCustomConfirm("出力するタイムカードデータがありません。", "しゅつりょく する データ が あり ませ ん。", () => {}, true);
            }
            return;
        }

        const excelData = [
            ["日付", "担当者名", "出勤時間", "休憩開始", "休憩終了", "退勤時間", "実働時間"]
        ];

        records.forEach(rec => {
            excelData.push([
                rec.date,
                rec.clerkName,
                rec.clockIn || '-',
                rec.breakStart || '-',
                rec.breakEnd || '-',
                rec.clockOut || '-',
                calculateWorkDuration(rec)
            ]);
        });

        const worksheet = XLSX.utils.aoa_to_sheet(excelData);
        worksheet['!cols'] = [
            { wch: 15 },
            { wch: 15 },
            { wch: 12 },
            { wch: 12 },
            { wch: 12 },
            { wch: 12 },
            { wch: 15 }
        ];

        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "タイムカード");

        const fileName = `タイムカード_${new Date().toISOString().slice(0,10)}.xlsx`;
        XLSX.writeFile(workbook, fileName);

        if (typeof playSound === 'function') playSound('success');
        if (typeof speak === 'function') speak("たいむかーど を しゅつりょく し まし た");
    } catch (err) {
        console.error(err);
        if (typeof playSound === 'function') playSound('error');
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm("タイムカードの出力に失敗しました。", "しゅつりょく に しっぱい し まし た。", () => {}, true);
        }
    }
}

// ------------------------------------------
// 機種移行・データ管理・ロゴ設定関連
// ------------------------------------------
function confirmResetAllData() {
    if (typeof resetStep !== 'undefined') resetStep = 1;
    if (typeof showCustomConfirm === 'function') {
        showCustomConfirm(
            "【注意 1/2】商品データと履歴を初期化します（会員・店員データは保護されます）。本当によろしいですか？",
            "【ちゅうい いち の ニ】しょうひん と りれき を 初期化 し ます。",
            handleResetStep,
            true
        );
    }
}

function handleResetStep(res) {
    if (!res) { if (typeof resetStep !== 'undefined') resetStep = 0; return; }
    if (typeof resetStep !== 'undefined' && resetStep === 1) {
        resetStep = 2;
        setTimeout(() => {
            if (typeof showCustomConfirm === 'function') {
                showCustomConfirm(
                    "【最終確認 2/2】商品と履歴のデータが削除されます。最終確認です。",
                    "【さいしゅう かくにん に の ニ】しょうひん と りれき の データ が さくじょ さ れ ます。",
                    handleResetStep,
                    true
                );
            }
        }, 100);
    } else if (typeof resetStep !== 'undefined' && resetStep === 2) {
        resetStep = 0;
        if (typeof products !== 'undefined') products = [];
        localStorage.removeItem('pos_products');
        localStorage.removeItem('pos_history');
        
        if (typeof playSound === 'function') playSound('success');
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm("商品と履歴データを初期化しました。（会員データと店員データは保持されています）", "しょうひん と りれき データ を 初期化 し まし た。", () => {
                if (typeof goHome === 'function') goHome();
            }, false);
        }
    }
}

// 現在の全データをひとつのオブジェクトにまとめる。
// local-backup.js（JSONファイルへの手動保存・自動保存の両方）から共通で使う。
function buildAllDataObject() {
    return {
        clerks: typeof clerks !== 'undefined' ? clerks : [],
        products: typeof products !== 'undefined' ? products : [],
        customers: typeof customers !== 'undefined' ? customers : [], 
        activeClerkName: typeof activeClerkName !== 'undefined' ? activeClerkName : '店員',
        history: JSON.parse(localStorage.getItem('pos_history')) || [],
        timecards: getTimecardData(),
        apiKey: localStorage.getItem('pos_api_key') || '',
        shopLogo: localStorage.getItem('pos_shop_logo') || '',
        // 追加：自動化バーコード（クーポン）・商品の種類・お会計完了画像も機種変更時に一緒に移行できるようにする
        discounts: JSON.parse(localStorage.getItem('pos_discounts') || '[]'),
        customGenres: JSON.parse(localStorage.getItem('pos_custom_genres') || '[]'),
        checkoutCompleteImage: localStorage.getItem('pos_checkout_complete_image') || '',
        // 追加：本日の釣銭準備金・営業終了状態も機種変更/復元時に一緒に戻せるようにする
        startCash: localStorage.getItem('pos_start_cash') || '',
        businessClosed: localStorage.getItem('pos_business_closed') || '',
        // 追加：レシート（ロゴ下）のメッセージ・画像も機種変更時に一緒に移行できるようにする
        receiptFooterText: localStorage.getItem('pos_receipt_footer_text') || '',
        receiptFooterImage: localStorage.getItem('pos_receipt_footer_image') || '',
        // 追加：会員番号の採番カウンター（machineをまたいで番号が重複しないように）
        memberNoCounter: localStorage.getItem('pos_member_no_counter') || '',
        savedAt: new Date().toISOString()
    };
}

// ------------------------------------------
// 【送る／受け取る】のクリップボード貼り付け方式は廃止しました。
// 現在は local-backup.js のJSONファイル書き出し・読み込み
// （downloadDataBackupFile / restoreDataFromBackupFileInput）に統一しています。
// buildAllDataObject() と applyImportedDataObject() は、その仕組みから
// 引き続き利用される共通処理として残しています。
// ------------------------------------------

// データオブジェクトを実際にlocalStorage・変数へ反映する共通処理。
// 「バックアップファイルから復元する」機能から呼び出される。
// options.reload : 反映後にページをリロードするか（既定: true）
// options.silent : 完了メッセージを表示しないか（既定: false）
function applyImportedDataObject(dataObj, options) {
    options = options || {};
    window.haruImportTasks = [];   // 時間がかかる処理は、ここに入れて終わるのを待つ
    if (dataObj.clerks && typeof clerks !== 'undefined') clerks = dataObj.clerks;
    if (dataObj.products && typeof products !== 'undefined') products = dataObj.products;
    if (dataObj.customers && typeof customers !== 'undefined') customers = dataObj.customers;
    if (dataObj.activeClerkName && typeof activeClerkName !== 'undefined') activeClerkName = dataObj.activeClerkName;
    if (dataObj.history) localStorage.setItem('pos_history', JSON.stringify(dataObj.history));
    if (dataObj.timecards) saveTimecardData(dataObj.timecards);

    if (dataObj.apiKey !== undefined) {
        localStorage.setItem('pos_api_key', dataObj.apiKey);
    }
    if (dataObj.shopLogo !== undefined) {
        localStorage.setItem('pos_shop_logo', dataObj.shopLogo);
    }
    if (Array.isArray(dataObj.discounts)) {
        localStorage.setItem('pos_discounts', JSON.stringify(dataObj.discounts));
    }
    if (Array.isArray(dataObj.customGenres)) {
        localStorage.setItem('pos_custom_genres', JSON.stringify(dataObj.customGenres));
    }
    if (dataObj.checkoutCompleteImage) {
        localStorage.setItem('pos_checkout_complete_image', dataObj.checkoutCompleteImage);
    }
    if (dataObj.startCash !== undefined && dataObj.startCash !== '') {
        localStorage.setItem('pos_start_cash', dataObj.startCash);
    }
    // 業務終了の状態はバックアップから戻さない（古い「終了」で上書きしないため。専用の同期で伝わる）
    if (dataObj.receiptFooterText !== undefined) {
        localStorage.setItem('pos_receipt_footer_text', dataObj.receiptFooterText);
    }
    if (dataObj.receiptFooterImage !== undefined) {
        localStorage.setItem('pos_receipt_footer_image', dataObj.receiptFooterImage);
    }
    if (dataObj.memberNoCounter !== undefined && dataObj.memberNoCounter !== '') {
        localStorage.setItem('pos_member_no_counter', dataObj.memberNoCounter);
    }

    if (typeof clerks !== 'undefined') localStorage.setItem('pos_clerks', JSON.stringify(clerks));
    if (typeof products !== 'undefined') localStorage.setItem('pos_products', JSON.stringify(products));
    if (typeof customers !== 'undefined') localStorage.setItem('pos_customers', JSON.stringify(customers));
    if (typeof activeClerkName !== 'undefined') localStorage.setItem('pos_active_clerk', activeClerkName);

    if (options.silent) {
        if (options.reload !== false) location.reload();
        return;
    }

    // 起動時の自動読み込み：画面を読み込み直さず、そのまま使えるようにする
    if (dataObj.autoRestore === true) {
        if (typeof applyShopLogo === 'function') applyShopLogo();
        return;
    }

    // 取り込みの後の処理（商品ボタンの写真の保存など）が全部終わってから「完了」を出す
    if (typeof window.showAppLoading === 'function') window.showAppLoading('データを取り込んでいます…');
    // この下の追加処理（他のファイル）が全部動いてから待ち始めるので、setTimeout を使う
    setTimeout(() => {
        const tasks = Promise.allSettled(window.haruImportTasks || []);
        const limit = new Promise(resolve => setTimeout(resolve, 20000));   // 通信できない時は20秒で先へ進む
        Promise.race([tasks, limit]).then(() => {
            if (options.reload !== false) {
                sessionStorage.setItem(HARU_IMPORT_DONE_KEY, '1');   // 読み込み直した後に「完了」を出す
                location.reload();
            } else {
                if (typeof window.hideAppLoading === 'function') window.hideAppLoading();
                showImportDoneMessage();
            }
        });
    }, 0);
}

const HARU_IMPORT_DONE_KEY = 'haru_import_done';
function showImportDoneMessage() {
    if (typeof playSound === 'function') playSound('success');
    if (typeof showCustomConfirm === 'function') {
        showCustomConfirm("データの取り込みがすべて完了しました！", "でーた の とりこみ が かんりょう し まし た！", () => {}, false);
    }
}
// 読み込み直して、画面の準備ができてから「完了」を出す
window.addEventListener('load', () => {
    if (sessionStorage.getItem(HARU_IMPORT_DONE_KEY) !== '1') return;
    sessionStorage.removeItem(HARU_IMPORT_DONE_KEY);
    setTimeout(showImportDoneMessage, 800);
});

function uploadShopLogo(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function(e) {
        const base64Image = e.target.result;
        localStorage.setItem('pos_shop_logo', base64Image);
        applyShopLogo();
        if (typeof playSound === 'function') playSound('success');
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm("お店のロゴ画像を保存しました！", "ロゴ画像を保存しました", () => {}, false);
        }
    };
    reader.readAsDataURL(file);
}

function clearShopLogo() {
    localStorage.removeItem('pos_shop_logo');
    applyShopLogo();
    if (typeof playSound === 'function') playSound('click');
    if (typeof showCustomConfirm === 'function') {
        showCustomConfirm("ロゴ画像を初期化しました。", "ろご がぞう を しょきか し まし た", () => {}, false);
    }
}

function applyShopLogo() {
    const logoData = localStorage.getItem('pos_shop_logo');
    const defaultLogo = "https://raw.githubusercontent.com/ishiinopasokon8610-afk/image-list/main/images/%E3%83%AD%E3%82%B4%E3%82%92%E8%A8%AD%E5%AE%9A%E3%81%99%E3%82%8B%E3%81%A8%E3%81%93%E3%81%93%E3%81%AB%E8%A1%A8%E7%A4%BA%E3%81%95%E3%82%8C%E3%81%BE%E3%81%99%E3%80%82.png";
    const logoSrc = logoData ? logoData : defaultLogo;

    const homeLogo = document.getElementById('home-shop-logo');
    if (homeLogo) homeLogo.src = logoSrc;

    const receiptLogo = document.getElementById('receipt-preview-logo');
    if (receiptLogo) receiptLogo.src = logoSrc;
}

function uploadHomeBg(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function(e) {
        const base64Image = e.target.result;
        localStorage.setItem('pos_home_bg', base64Image);
        applyHomeBg();
        if (typeof playSound === 'function') playSound('success');
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm("ホーム画面の背景を保存しました！", "ホーム画面の背景を保存しました", () => {}, false);
        }
    };
    reader.readAsDataURL(file);
}

function clearHomeBg() {
    localStorage.removeItem('pos_home_bg');
    applyHomeBg();
    if (typeof playSound === 'function') playSound('click');
    if (typeof showCustomConfirm === 'function') {
        showCustomConfirm("ホーム画面の背景を初期化しました。", "ほーむがめん の はいけい を しょきか し まし た", () => {}, false);
    }
}

function applyHomeBg() {
    const bgData = localStorage.getItem('pos_home_bg');
    const homeScreen = document.getElementById('home-screen');
    if (!homeScreen) return;

    if (bgData) {
        homeScreen.style.backgroundImage = `url('${bgData}')`;
        homeScreen.style.backgroundSize = 'cover';
        homeScreen.style.backgroundPosition = 'center';
        homeScreen.style.backgroundRepeat = 'no-repeat';
    } else {
        // 未設定時は、あらかじめ用意されているデザイン（style.css等）に戻す
        homeScreen.style.backgroundImage = '';
        homeScreen.style.backgroundSize = '';
        homeScreen.style.backgroundPosition = '';
        homeScreen.style.backgroundRepeat = '';
    }
}

// ------------------------------------------
// 履歴管理（閲覧制限・権限フィルター・エクセル出力）
// ------------------------------------------
function renderHistory() {
    const tbody = document.getElementById('history-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    
    let historyList = JSON.parse(localStorage.getItem('pos_history')) || [];
    
    if (currentHistoryViewer && currentHistoryViewer !== 'manager') {
        historyList = historyList.filter(rec => rec.clerk === currentHistoryViewer);
    }

    const exportBtn = document.querySelector('.csv-export-btn');
    const historyBtnContainer = document.querySelector('.history-btn-container');
    const isManager = (currentHistoryViewer === 'manager') || isManagerAuthorized();

    if (exportBtn) exportBtn.style.display = isManager ? 'inline-block' : 'none';
    if (historyBtnContainer) historyBtnContainer.style.display = isManager ? 'flex' : 'none';

    if (historyList.length === 0) { 
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">表示できる履歴がありません</td></tr>'; 
        return; 
    }

    historyList.forEach(rec => {
        const tr = document.createElement('tr');
        let changeInfo = rec.change !== undefined ? ` (預:¥${rec.deposit.toLocaleString()} / 釣:¥${rec.change.toLocaleString()})` : '';
        tr.innerHTML = `<td style="text-align:center;"><input type="checkbox" class="hist-check" value="${rec.id}"></td><td>${rec.date}</td><td>${rec.clerk}</td><td style="font-weight:bold; color:#d35400;">¥${rec.total.toLocaleString()}${changeInfo}</td><td>${rec.payment}</td><td style="font-size:12px;">${rec.items}</td>`;
        tbody.appendChild(tr);
    });
}

function deleteSelectedHistory() {
    if (currentHistoryViewer !== 'manager' && !isManagerAuthorized()) {
        if (typeof playSound === 'function') playSound('error');
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm("履歴の削除は店長のみ可能です。", "りれき の さくじょ は てんちょう のみ かのう です。", () => {}, true);
        } else {
            alert("履歴の削除は店長のみ可能です。");
        }
        return;
    }

    const checks = document.querySelectorAll('.hist-check:checked');
    if (checks.length === 0) { 
        if (typeof playSound === 'function') playSound('error'); 
        return; 
    }
    if (typeof showCustomConfirm === 'function') {
        showCustomConfirm("選択した履歴を削除しますか？", "せんたく し た りれき を さくじょ し ます か？", (res) => {
            if (!res) return;
            let historyList = JSON.parse(localStorage.getItem('pos_history')) || [];
            const ids = Array.from(checks).map(cb => parseInt(cb.value));
            historyList = historyList.filter(rec => !ids.includes(rec.id));
            localStorage.setItem('pos_history', JSON.stringify(historyList));
            if (typeof playSound === 'function') playSound('click'); 
            renderHistory();
            if (typeof speak === 'function') speak("りれき を さくじょ し まし た");
        }, true);
    }
}

function clearAllHistory() {
    if (currentHistoryViewer !== 'manager' && !isManagerAuthorized()) {
        if (typeof playSound === 'function') playSound('error');
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm("すべての履歴の削除は店長のみ可能です。", "すべての りれき の さくじょ は てんちょう のみ かのう です。", () => {}, true);
        } else {
            alert("すべての履歴の削除は店長のみ可能です。");
        }
        return;
    }

    if (typeof showCustomConfirm === 'function') {
        showCustomConfirm("すべての履歴を本当に削除しますか？", "すべての りれき を ほんとう に さくじょ し ます か？", (res) => {
            if (!res) return;
            localStorage.removeItem('pos_history');
            if (typeof playSound === 'function') playSound('click'); 
            renderHistory();
            if (typeof speak === 'function') speak("すべての りれき を さくじょ し まし た");
        }, true);
    }
}

// ==========================================
// お会計履歴のエクセル(.xlsx)出力機能（店長限定）
// ==========================================
function exportHistorycsv() {
    try {
        if (typeof playSound === 'function') playSound('click');
        
        // currentHistoryViewer === 'manager' の判定を追加修正
        const isManager = (currentHistoryViewer === 'manager') || isManagerAuthorized();

        if (!isManager) {
            if (typeof playSound === 'function') playSound('error');
            if (typeof showCustomConfirm === 'function') {
                showCustomConfirm("エクセル(.xlsx)の保存は店長のみ可能です。", "えくせる の ほぞん は てんちょう のみ かのう です。", () => {}, true);
            } else {
                alert("エクセル(.xlsx)の保存は店長のみ可能です。");
            }
            return;
        }
        
        const historyData = JSON.parse(localStorage.getItem('pos_history')) || [];
        if (historyData.length === 0) {
            if (typeof showCustomConfirm === 'function') {
                showCustomConfirm("出力する履歴がありません。", "しゅつりょく する りれき が あり ませ ん。", () => {}, true);
            } else {
                alert("出力する履歴がありません。");
            }
            return;
        }

        const excelData = [];
        excelData.push(["日時", "担当者", "合計金額", "支払方法", "購入内容"]);

        historyData.forEach(item => {
            const date = item.date || '-';
            const clerk = item.clerk || '-';
            const total = item.total !== undefined ? Number(item.total) : 0;
            const payMethod = item.payment || item.payMethod || '-';
            
            let itemsText = '-';
            const rawItems = item.items || item.cart || item.product || item.goods || item.details;
            
            if (rawItems) {
                let parsedItems = rawItems;
                if (typeof rawItems === 'string') {
                    try {
                        parsedItems = JSON.parse(rawItems);
                    } catch (e) {
                        itemsText = rawItems.replace(/<[^>]*>/g, '').trim();
                    }
                }

                if (Array.isArray(parsedItems)) {
                    itemsText = parsedItems.map(i => {
                        if (typeof i === 'object' && i !== null) {
                            const name = i.name || i.title || i.productName || '商品';
                            const price = i.price !== undefined ? i.price : 0;
                            const qty = i.quantity !== undefined ? i.quantity : (i.qty || 1);
                            return `${name} (${price}円×${qty})`;
                        } else {
                            return String(i);
                        }
                    }).join(' / ');
                } else if (typeof parsedItems === 'object' && parsedItems !== null && itemsText === '-') {
                    const name = parsedItems.name || parsedItems.title || '商品';
                    const price = parsedItems.price || 0;
                    const qty = parsedItems.quantity || parsedItems.qty || 1;
                    itemsText = `${name} (${price}円×${qty})`;
                }
            }

            excelData.push([date, clerk, total, payMethod, itemsText]);
        });

        const worksheet = XLSX.utils.aoa_to_sheet(excelData);
        worksheet['!cols'] = [
            { wch: 20 },
            { wch: 12 },
            { wch: 12 },
            { wch: 12 },
            { wch: 50 }
        ];

        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "お会計履歴");

        const fileName = `お会計履歴_${new Date().toISOString().slice(0,10)}.xlsx`;
        XLSX.writeFile(workbook, fileName);

        if (typeof playSound === 'function') playSound('success');
        if (typeof speak === 'function') speak("りれき を しゅつりょく し まし た");

    } catch (err) {
        console.error(err);
        if (typeof playSound === 'function') playSound('error');
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm("履歴の出力に失敗しました。", "りれき の しゅつりょく に しっぱい し まし た。", () => {}, true);
        }
    }
}

// 履歴画面を離れた時と店長ロックがかかった時は、「店長として閲覧中」を解除する
// （担当者の絞り込みは、全員分が見えてしまわないように残す）
(function resetManagerViewer() {
    let wasOpen = false;
    let wasAuthed = false;
    setInterval(() => {
        const screen = document.getElementById('history-screen');
        const open = !!screen && screen.classList.contains('active');
        const authed = typeof managerAuthDone !== 'undefined' && !!managerAuthDone;
        if (currentHistoryViewer === 'manager' && ((wasOpen && !open) || (wasAuthed && !authed))) {
            currentHistoryViewer = null;
            if (open) renderHistory(); // 削除・保存ボタンを隠す
        }
        wasOpen = open;
        wasAuthed = authed;
    }, 300);
})();

// ------------------------------------------
// 起動時の初期化処理
// ------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
    applyShopLogo();
    applyHomeBg();

    if (sessionStorage.getItem('pos_manager_auth') === 'true') {
        if (typeof managerAuthDone !== 'undefined') managerAuthDone = true;
    }
    updateManagerButtonState();

    const janInput = document.getElementById('jan-input');
    if (janInput) {
        let isNavigatingToCheckout = false; 

        janInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.stopPropagation(); 
                if (janInput.value.trim() === '') {
                    e.preventDefault();
                    if (isNavigatingToCheckout) return;
                    isNavigatingToCheckout = true;

                    if (typeof openCheckout === 'function') {
                        openCheckout();
                    }

                    setTimeout(() => {
                        isNavigatingToCheckout = false;
                    }, 500);
                } else {
                    e.preventDefault();
                    if (typeof submitInput === 'function') {
                        submitInput();
                    }
                }
            }
        });
    }
});

// ------------------------------------------
// 自動ロックの後、開いたままの店長用画面をタップしたら店長認証を出す
// ------------------------------------------
(function reauthOnTapAfterLock() {
    const TARGETS = {
        'migration-screen': 'migration',
        'product-screen': 'product',
        'discount-screen': 'discount',
        'history-screen': 'history',
        'customer-mgmt-screen': 'customer'
    };
    let wasAuthed = false; // この画面で認証していた場合だけ出す
    const currentTarget = () => {
        const screen = document.querySelector('.screen.active');
        return screen ? TARGETS[screen.id] : undefined;
    };
    const authed = () => typeof managerAuthDone !== 'undefined' && !!managerAuthDone;
    setInterval(() => {
        if (authed()) wasAuthed = true;
        else if (!currentTarget()) wasAuthed = false;
    }, 500);
    function guard(e) {
        const target = currentTarget();
        if (!wasAuthed || authed() || !target) return;
        // セルフレジ・券売機・呼び出しなど、上に重ねた画面のボタンでは出さない
        const screen = document.querySelector('.screen.active');
        if (!screen || !screen.contains(e.target)) return;
        if (e.target.closest && e.target.closest('#seat-guide-overlay, #ticket-machine-root, #self-checkout-root, #touch-panel-overlay')) return;
        // 認証の画面と「ホーム」に戻るボタンは、そのまま押せる
        if (e.target.closest && e.target.closest('#manager-auth-modal, .back-btn')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.type !== 'click') return;
        const modal = document.getElementById('manager-auth-modal');
        if (!modal || modal.style.display !== 'flex') requestManagerAuth(target);
    }
    window.addEventListener('pointerdown', guard, true);
    window.addEventListener('click', guard, true);
})();

// ------------------------------------------
// 認証の入力欄で、ブラウザのパスワードマネージャーを出さない
// （type="password" をやめて、CSSで ● 表示にする）
// ------------------------------------------
(function noPasswordManager() {
    if (!(window.CSS && CSS.supports && CSS.supports('-webkit-text-security', 'disc'))) return;
    function fix() {
        document.querySelectorAll('input[type="password"]:not(#page-save-guard-input)').forEach((el) => {
            el.type = 'text';
            el.style.webkitTextSecurity = 'disc';
            el.setAttribute('autocomplete', 'off');
            el.setAttribute('autocapitalize', 'off');
            el.setAttribute('spellcheck', 'false');
            el.setAttribute('data-lpignore', 'true');
            el.setAttribute('data-1p-ignore', 'true');
            el.setAttribute('data-bwignore', 'true');
        });
    }
    function start() {
        fix();
        new MutationObserver(fix).observe(document.body, { childList: true, subtree: true });
    }
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
