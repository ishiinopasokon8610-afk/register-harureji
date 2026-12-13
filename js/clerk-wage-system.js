// ==========================================
// clerk-wage-system.js
// ------------------------------------------
// 【変更】担当者管理画面の「時給」欄（追加フォームの時給入力・一覧の時給列）は廃止した。
// 給与の金額は、担当者管理画面の「雇用区分・給与設定」表（wage-payroll-system.js）に一本化。
//
// このファイルは、タイムカードのXLSX書き出し（timecard-export-system.js）が
// getClerkWage() / setClerkWage() を使っている場合に壊れないよう、関数だけ残している。
// getClerkWage() は、その担当者の雇用区分の「平日 時給」を返す
// （計算方法が「日給（固定）」の区分は 0 を返す）。
// ==========================================

const CLERK_WAGE_STORAGE_KEY = 'pos_clerk_wages';

function getClerkWageMap() {
    try {
        return JSON.parse(localStorage.getItem(CLERK_WAGE_STORAGE_KEY) || '{}');
    } catch (e) {
        return {};
    }
}

function saveClerkWageMap(map) {
    localStorage.setItem(CLERK_WAGE_STORAGE_KEY, JSON.stringify(map));
}

function getClerkWage(clerkName) {
    try {
        if (typeof getWageRates === 'function' && typeof getEmploymentTypeForClerk === 'function') {
            const cfg = getWageRates()[getEmploymentTypeForClerk(clerkName)];
            if (cfg) return cfg.mode === 'hourly' ? (Number(cfg.weekdayHourly) || 0) : 0;
        }
    } catch (e) { /* 旧データへ */ }
    const v = getClerkWageMap()[clerkName];
    return (typeof v === 'number' && v > 0) ? v : 0;
}

function setClerkWage(clerkName, wage) {
    if (!clerkName) return;
    const map = getClerkWageMap();
    const n = Number(wage);
    if (!n || n <= 0) delete map[clerkName]; else map[clerkName] = n;
    saveClerkWageMap(map);
}
