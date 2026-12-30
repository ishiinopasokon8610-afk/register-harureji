// ==========================================
// 日報システム（精算レシート／決済端末日計／部門別・商品別）
// ------------------------------------------
// 【やること】
//  ・売上管理で「本日の業務を終了」した時、これまでの精算レシート写真(PNG)に加えて、CSVも自動保存する
//  ・終了時の内容をこの端末に記録しておき、あとから「日報・レシート再発行」で、写真もCSVも何度でも出せる
//  ・決済端末の日計レシートの金額を入力して、レジ側の売上と照合できる（任意）
//
// 【出すもの】
//  1. 精算レシート：総売上高・純売上高／税率別（10%・8%）の対象額と消費税額／決済方法別／
//                  現金在高（理論値）と過不足／客数・客単価・取引件数／返品・取消
//  2. 決済端末の日計レシート：ブランド・決済種別ごとの合計金額と件数（レジ側の集計）
//  3. 部門別・商品別売上レシート
//
// 【前提】
//  ・売上の履歴は localStorage の pos_history（sales-mgmt.js と同じもの）を使う
//  ・商品の金額（cartSnapshot の price × qty）は税込として扱う（sales-mgmt.js の税区分内訳と同じ考え方）
//  ・消費税額は「1会計・1税率ごとに税込額から計算して切り捨て」。申告用の参考値
//  ・返品は、返金した時に残す控え（pos_refund_log）から数える（返金すると履歴からは消えるため）
// ==========================================
(function () {
    'use strict';

    const STORE_KEY = 'pos_daily_reports';      // 日報の保存場所（日付ごと）
    const AUTO_PNG_KEY = 'pos_daily_report_auto_png'; // 終了時に3枚とも写真保存するか
    const KEEP_DAYS = 60;   // localStorage を圧迫しすぎないよう、日報の保存は60日分
    const DENOMS = [10000, 5000, 1000, 500, 100, 50, 10, 5, 1];
    const KIND_ORDER = ['現金', 'クレジットカード', '電子マネー', 'QRコード決済', 'ポイント', 'その他'];
    const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

    // ---------- 小さな道具 ----------
    const pad = n => String(n).padStart(2, '0');
    const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
    const dateKeyOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    const timeLabelOf = d => dateKeyOf(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    const yen = n => (n < 0 ? '-' : '') + '¥' + Math.abs(Math.round(n)).toLocaleString();
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    // Excelで開いた時に日付データへ自動変換されて「#####」にならないよう、文字として分かる形にする
    const timeJa = d => d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    function dateLabel(key) {
        const p = key.split('-').map(Number);
        const d = new Date(p[0], p[1] - 1, p[2]);
        return key + '（' + WEEK[d.getDay()] + '）';
    }

    function recDate(it) {
        if (!it) return null;
        const t = it.dateISO ? new Date(it.dateISO) : (it.date ? new Date(it.date) : null);
        return (t && !isNaN(t.getTime())) ? t : null;
    }
    function loadHistory() {
        try {
            const h = JSON.parse(localStorage.getItem('pos_history') || '[]');
            return Array.isArray(h) ? h : [];
        } catch (e) { return []; }
    }

    // ---------- 決済方法の分類 ----------
    function payKind(name) {
        const s = String(name || '');
        if (s === '現金' || (/現金/.test(s) && !/キャッシュレス/.test(s))) return '現金';
        if (/ポイント/.test(s)) return 'ポイント';
        if (/クレジット|カード|VISA|Master|JCB|AMEX|Diners/i.test(s)) return 'クレジットカード';
        if (/QR|PayPay|ペイペイ|楽天ペイ|d払い|au ?PAY|メルペイ|LINE ?Pay|Alipay|WeChat|バーコード決済/i.test(s)) return 'QRコード決済';
        if (/電子マネー|Suica|PASMO|交通系|ICOCA|PiTaPa|QUICPay|nanaco|WAON|Edy|スイカ|(^|[^A-Za-z])iD([^A-Za-z]|$)/i.test(s)) return '電子マネー';
        return 'その他';
    }

    // ---------- 履歴1件の見分け ----------
    function isVoidRec(it) {
        return it.voided === true || it.cancelled === true || it.canceled === true || it.isCancel === true ||
            ['cancelled', 'canceled', 'void', 'voided', '取消', '取り消し'].indexOf(it.status) >= 0;
    }
    function isReturnRec(it) {
        return num(it.total) < 0 || it.isRefund === true || it.refund === true || it.isReturn === true ||
            it.type === 'refund' || it.type === '返金' || it.type === '返品';
    }
    function isRefundedFlag(it) {
        return it.refunded === true || !!it.refundedAt || it.status === 'refunded' || it.status === '返金済み';
    }
    function custCount(it) {
        const c = [it.customers, it.customerCount, it.guestCount, it.guests, it.people, it.numPeople]
            .filter(v => typeof v === 'number' || typeof v === 'string')
            .map(Number).find(n => isFinite(n) && n > 0);
        return c || 1;
    }

    // ---------- 返金の控え ----------
    // 返金すると、その会計は pos_history から削除される（refund.js）。
    // そのままだと日報に返品が出ないので、削除する前に控えを残しておく。
    const REFUND_LOG_KEY = 'pos_refund_log';
    function loadRefundLog() {
        try { const a = JSON.parse(localStorage.getItem(REFUND_LOG_KEY) || '[]'); return Array.isArray(a) ? a : []; }
        catch (e) { return []; }
    }
    window.dailyReportLogRefund = function (record) {
        if (!record) return;
        let log = loadRefundLog();
        // refund.js 側からも呼ばれた場合に、同じ会計を二重に控えないようにする
        if (record.id !== undefined && record.id !== null && log.some(e => e.record && e.record.id === record.id)) return;
        log.unshift({ refundedAt: new Date().toISOString(), record: JSON.parse(JSON.stringify(record)) });
        const limit = Date.now() - 60 * 24 * 3600 * 1000;
        log = log.filter(e => new Date(e.refundedAt).getTime() >= limit).slice(0, 150);
        for (;;) {
            try { localStorage.setItem(REFUND_LOG_KEY, JSON.stringify(log)); return; }
            catch (e) { if (log.length <= 1) return; log = log.slice(0, Math.floor(log.length / 2)); }
        }
    };
    // refund.js の finalizeRefundDeletion()（履歴から削除する処理）の直前に、控えを残す。
    // refund.js を書き換えなくても動くように、この場で包んでおく。
    (function hookRefundLog() {
        let tries = 0;
        (function tryHook() {
            const f = window.finalizeRefundDeletion;
            if (typeof f !== 'function') { if (tries++ < 40) setTimeout(tryHook, 500); return; }
            if (f.__drs) return;
            const wrapped = function () {
                try {
                    if (typeof selectedRefundIndex !== 'undefined' && selectedRefundIndex !== null) {
                        const t = loadHistory()[selectedRefundIndex];
                        if (t) window.dailyReportLogRefund(t);
                    }
                } catch (e) { console.warn('返金の控えの保存に失敗しました:', e); }
                return f.apply(this, arguments);
            };
            wrapped.__drs = true;
            window.finalizeRefundDeletion = wrapped;
        })();
    })();
    // 今日返金した「前の日の会計」の、現金・キャッシュレス別の返金額（売上管理画面の理論値用）
    window.dailyReportRefundsFromOtherDays = function () {
        const today = dateKeyOf(new Date());
        const res = { cash: 0, cashless: 0 };
        loadRefundLog().forEach(e => {
            const ra = new Date(e.refundedAt);
            if (isNaN(ra.getTime()) || dateKeyOf(ra) !== today) return;
            const od = recDate(e.record);
            if (od && dateKeyOf(od) === today) return;   // 同じ日の会計は、履歴から消えるだけで合っている
            const amt = Math.abs(Math.round(num(e.record.total)));
            const m = String(e.record.payMethod || e.record.payment || '');
            const k = payKind(m);
            if (k === '現金') res.cash += amt; else if (k !== 'ポイント') res.cashless += amt;
        });
        return res;
    };

    // ---------- 集計 ----------
    function buildReport(key, opt) {
        opt = opt || {};
        const recs = loadHistory().filter(it => { const d = recDate(it); return d && dateKeyOf(d) === key; });
        const hasNeg = recs.some(it => !isVoidRec(it) && isReturnRec(it));

        const S = { count: 0, gross: 0, discount: 0, retCount: 0, retAmount: 0, voidCount: 0, voidAmount: 0, customers: 0 };
        const taxIncl = { 10: 0, 8: 0, 0: 0 }, taxAmt = { 10: 0, 8: 0, 0: 0 };
        const payMap = {}, termMap = {}, itemMap = {}, genreMap = {};
        let cashGross = 0, cashRet = 0, noDetail = 0, mismatch = 0;

        // 税込の金額から消費税額を出す（1会計・1税率ごとに切り捨て。レジのレシートと同じ）
        const taxOf = (x, k) => x >= 0 ? Math.floor(x * k / (100 + k)) : -Math.floor(-x * k / (100 + k));

        // mode: 'sale'（売上）／'return'（返品）
        // レジ(register.js)の履歴は、値引きが「マイナス金額の商品行」、ポイント利用は pointsUsed として入っている。
        //   商品行の合計 ＝ 請求額(total) ＋ ポイント利用額
        function addTx(it, mode) {
            const total = Math.round(num(it.total));
            const absTotal = Math.abs(total);
            const pts = Math.max(0, Math.round(num(it.pointsUsed)));
            const method = String(it.payMethod || it.payment || '不明');
            const kind = payKind(method);
            const lines = Array.isArray(it.cartSnapshot) ? it.cartSnapshot.filter(Boolean) : [];
            let rawSum = 0;
            lines.forEach(ci => { rawSum += num(ci.price) * num(ci.qty); });
            // 返品は、全体がマイナスになるようにそろえる
            const mult = mode === 'return' ? (rawSum > 0 ? -1 : 1) : 1;

            const byRate = { 10: 0, 8: 0, 0: 0 };
            let pos = 0, neg = 0;
            if (lines.length) {
                lines.forEach(ci => {
                    const q = num(ci.qty);
                    const v = num(ci.price) * q * mult;
                    const rate = (ci.taxRate === 8 || ci.taxRate === 0) ? ci.taxRate : 10;
                    byRate[rate] += v;
                    if (v >= 0) pos += v; else neg += -v;
                    const name = String(ci.name || ci.productName || ci.title || '（名称なし）');
                    const genre = String(ci.genre || ci.category || ci.department || '未分類');
                    const ik = genre + '\u0001' + name;
                    const m = itemMap[ik] || (itemMap[ik] = { genre: genre, name: name, qty: 0, amount: 0 });
                    m.qty += q * mult; m.amount += v;
                    const g = genreMap[genre] || (genreMap[genre] = { genre: genre, qty: 0, amount: 0 });
                    g.qty += q * mult; g.amount += v;
                });
            } else {
                // 商品明細のない古い履歴：請求額＋ポイントを10%として扱う
                const v = (absTotal + pts) * (mode === 'return' ? -1 : 1);
                byRate[10] = v; if (v >= 0) pos = v; else neg = -v;
                noDetail++;
            }
            const lineSum = pos - neg;     // 値引き後の売上（ポイント利用前）
            // 明細の合計と、請求額＋ポイントが合わない会計を数える（税抜価格の設定や端数処理などで起こりうる）
            if (lines.length && Math.abs(Math.abs(lineSum) - (absTotal + pts)) > 0) mismatch++;

            [10, 8, 0].forEach(k => {
                taxIncl[k] += byRate[k];
                if (k > 0) taxAmt[k] += taxOf(byRate[k], k);
            });

            if (mode === 'sale') {
                S.count++; S.gross += pos; S.discount += neg; S.customers += custCount(it);
            } else {
                S.retCount++; S.retAmount += Math.abs(lineSum);
            }

            // 決済方法別：実際に支払われた金額（請求額）と、ポイント利用額
            if (absTotal > 0 || pts === 0) {
                const pk = kind + '\u0001' + method;
                const p = payMap[pk] || (payMap[pk] = { kind: kind, name: method, count: 0, amount: 0, retCount: 0, retAmount: 0 });
                if (mode === 'sale') { p.count++; p.amount += absTotal; } else { p.retCount++; p.retAmount += absTotal; }
                if (kind === '現金') { if (mode === 'sale') cashGross += absTotal; else cashRet += absTotal; }
                if (kind !== '現金' && kind !== 'ポイント') {
                    const brand = String(it.cardBrand || it.brand || '');
                    const tk = method + '\u0001' + brand;
                    const t = termMap[tk] || (termMap[tk] = { key: method + (brand ? '／' + brand : ''), kind: kind, name: method, brand: brand, count: 0, amount: 0, retCount: 0, retAmount: 0 });
                    if (mode === 'sale') { t.count++; t.amount += absTotal; } else { t.retCount++; t.retAmount += absTotal; }
                }
            }
            if (pts > 0) {
                const pk2 = 'ポイント\u0001ポイント';
                const pp = payMap[pk2] || (payMap[pk2] = { kind: 'ポイント', name: 'ポイント', count: 0, amount: 0, retCount: 0, retAmount: 0 });
                if (mode === 'sale') { pp.count++; pp.amount += pts; } else { pp.retCount++; pp.retAmount += pts; }
            }
        }

        recs.forEach(it => {
            if (isVoidRec(it)) { S.voidCount++; S.voidAmount += Math.abs(Math.round(num(it.total))); return; }
            if (isReturnRec(it)) { addTx(it, 'return'); return; }
            addTx(it, 'sale');
            // 元の会計に「返金済み」の印だけが付いていて、マイナスの履歴が無い場合は、返品としても数える
            if (!hasNeg && isRefundedFlag(it)) addTx(it, 'return');
        });

        // 返金した会計（履歴からは削除されている）を、返品として入れる
        loadRefundLog().forEach(e => {
            const ra = new Date(e.refundedAt);
            if (isNaN(ra.getTime()) || dateKeyOf(ra) !== key || !e.record) return;
            const od = recDate(e.record);
            // 同じ日の会計なら、履歴から消えているので、売上として戻したうえで返品として引く（差し引きゼロ）
            if (od && dateKeyOf(od) === key) addTx(e.record, 'sale');
            addTx(e.record, 'return');
        });

        const net = S.gross - S.discount - S.retAmount;
        const taxTotal = taxAmt[10] + taxAmt[8];
        const avg = S.customers > 0 ? Math.round(net / S.customers) : 0;

        const pay = Object.keys(payMap).map(k => payMap[k]).map(p => Object.assign(p, { net: p.amount - p.retAmount }))
            .sort((a, b) => (KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)) || (b.net - a.net));
        const tv = opt.terminalVals || {};
        const terminal = Object.keys(termMap).map(k => termMap[k]).map(t => {
            const raw = tv[t.key];
            const has = raw !== undefined && raw !== null && String(raw).trim() !== '';
            return Object.assign(t, { net: t.amount - t.retAmount, terminalAmount: has ? Math.round(num(raw)) : null });
        }).sort((a, b) => (KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)) || (b.net - a.net));

        const startCash = (opt.startCash === undefined) ? null : opt.startCash;
        const cashNet = cashGross - cashRet;
        const theory = startCash === null ? null : startCash + cashNet;
        let counted = (opt.counted === undefined) ? null : opt.counted;
        let diff = (opt.diff === undefined) ? null : opt.diff;
        if (counted !== null && diff === null && theory !== null) diff = counted - theory;

        const warn = [];
        if (mismatch > 0) warn.push('商品明細の合計と請求額が合わない会計が' + mismatch + '件あります。売上は商品明細で、決済方法別は請求額で集計しているため、差が出ることがあります');
        if (noDetail > 0) warn.push('商品明細のない会計が' + noDetail + '件あります（10%として集計）');

        return {
            version: 1,
            date: key,
            closedAt: opt.closedAt || null,
            closedBy: opt.closedBy || '',
            rebuilt: !!opt.rebuilt,
            sales: {
                count: S.count, gross: S.gross, discount: S.discount, retCount: S.retCount, retAmount: S.retAmount,
                voidCount: S.voidCount, voidAmount: S.voidAmount, net: net, taxTotal: taxTotal, netExTax: net - taxTotal,
                customers: S.customers, avg: avg
            },
            tax: {
                10: { incl: taxIncl[10], tax: taxAmt[10], excl: taxIncl[10] - taxAmt[10] },
                8: { incl: taxIncl[8], tax: taxAmt[8], excl: taxIncl[8] - taxAmt[8] },
                0: { incl: taxIncl[0] }
            },
            pay: pay,
            cash: { start: startCash, gross: cashGross, ret: cashRet, net: cashNet, theory: theory, counted: counted, diff: diff, counts: opt.counts || null },
            terminal: terminal,
            genres: Object.keys(genreMap).map(k => genreMap[k]).sort((a, b) => b.amount - a.amount),
            items: Object.keys(itemMap).map(k => itemMap[k]).sort((a, b) => (a.genre === b.genre ? b.amount - a.amount : (a.genre < b.genre ? -1 : 1))),
            warn: warn
        };
    }

    // ---------- 保存と読み出し ----------
    function loadReports() {
        try {
            const o = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
            return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
        } catch (e) { return {}; }
    }
    function saveReport(r) {
        const all = loadReports();
        // 同じ日でも、担当者ごとに1件ずつ残す
        all[r.date] = JSON.parse(window.haruMergeDailyReports(
            JSON.stringify({ [r.date]: all[r.date] || undefined }), JSON.stringify({ [r.date]: r })))[r.date];
        let ks = Object.keys(all).sort();
        while (ks.length > KEEP_DAYS) delete all[ks.shift()];
        for (;;) {
            try { localStorage.setItem(STORE_KEY, JSON.stringify(all)); return true; }
            catch (e) {
                ks = Object.keys(all).sort().filter(k => k !== r.date);
                if (!ks.length) return false;   // 容量オーバーで、古い日報から削って入れ直す
                delete all[ks[0]];
            }
        }
    }
    function reportFor(value) {
        const i = value.indexOf('|');
        const key = i < 0 ? value : value.slice(0, i);
        const day = loadReports()[key];
        const saved = (i >= 0 && day && day.byStaff && day.byStaff[value.slice(i + 1)]) || day;
        if (saved) return saved;
        const isToday = key === dateKeyOf(new Date());
        return buildReport(key, { rebuilt: true, startCash: isToday ? (parseInt(localStorage.getItem('pos_start_cash'), 10) || 0) : null });
    }
    function availableDates() {
        const set = {};
        Object.keys(loadReports()).forEach(k => set[k] = 'saved');
        loadHistory().forEach(it => { const d = recDate(it); if (d) { const k = dateKeyOf(d); if (!set[k]) set[k] = 'history'; } });
        // 返金だけがあった日も選べるようにする
        loadRefundLog().forEach(e => { const d = new Date(e.refundedAt); if (!isNaN(d.getTime())) { const k = dateKeyOf(d); if (!set[k]) set[k] = 'history'; } });
        return Object.keys(set).sort().reverse().slice(0, 120).map(k => ({ key: k, saved: set[k] === 'saved' }));
    }

    // ---------- 画面からの読み取り ----------
    function readCountsFromScreen() {
        const counts = {}; let any = false, total = 0;
        DENOMS.forEach(d => {
            const el = document.getElementById('end-' + d);
            const n = el ? parseInt(el.value, 10) : 0;
            counts[d] = n > 0 ? n : 0;
            if (el && el.value !== '') any = true;
            total += d * counts[d];
        });
        return { counts: counts, any: any, total: total };
    }
    const termVals = {};   // 決済端末の日計金額（入力途中の値を覚えておく）
    function currentOpt() {
        const c = readCountsFromScreen();
        const start = parseInt(localStorage.getItem('pos_start_cash'), 10) || 0;
        const o = { startCash: start, terminalVals: termVals };
        if (c.any) { o.counts = c.counts; o.counted = c.total; }
        return o;
    }

    // ---------- CSV ----------
    function csvCell(v) {
        if (v === null || v === undefined) return '';
        const s = String(v);
        return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }
    function csvRows(r, which) {
        const out = [], push = (...a) => out.push(a), blank = () => out.push([]);
        const S = r.sales, C = r.cash;
        const nz = v => (v === null || v === undefined) ? '' : v;
        if (which === 'all' || which === 'settle') {
            push('■精算レシート（日計）');
            push('日付', dateLabel(r.date));
            push('締め時刻', r.closedAt ? timeJa(new Date(r.closedAt)) : '');
            push('担当', r.closedBy || '');
            if (r.rebuilt) push('備考', '履歴から再集計（現金の実査データなし）');
            blank();
            push('【売上】', '金額（円）');
            push('総売上高（税込・値引前）', S.gross);
            push('値引合計', -S.discount);
            push('返品合計', -S.retAmount);
            push('純売上高（税込）', S.net);
            push('うち消費税額', S.taxTotal);
            push('純売上高（税抜）', S.netExTax);
            blank();
            push('【税率ごとの内訳】', '対象額（税込）', '対象額（税抜）', '消費税額');
            push('10%', r.tax[10].incl, r.tax[10].excl, r.tax[10].tax);
            push('8%（軽減税率）', r.tax[8].incl, r.tax[8].excl, r.tax[8].tax);
            push('非課税・免税', r.tax[0].incl, r.tax[0].incl, 0);
            blank();
            push('【決済方法別の売上】', '決済方法', '件数', '売上金額', '返金件数', '返金金額', '差引金額');
            r.pay.forEach(p => push(p.kind, p.name, p.count, p.amount, p.retCount, p.retAmount, p.net));
            blank();
            push('【現金在高】', '金額（円）');
            push('準備金（釣銭）', nz(C.start));
            push('現金売上（返金控除後）', C.net);
            push('現金在高（理論値）', nz(C.theory));
            push('実際に数えた現金', nz(C.counted));
            push('過不足（実際－理論）', nz(C.diff));
            if (C.counts) { DENOMS.forEach(d => push(d + '円 枚数', C.counts[d] || 0)); }
            blank();
            push('【客数・取引】', '値');
            push('取引件数', S.count);
            push('客数（1会計＝1人として集計）', S.customers);
            push('客単価（純売上÷客数）', S.avg);
            push('返品件数', S.retCount);
            push('返品金額', S.retAmount);
            push('取消件数', S.voidCount);
            push('取消金額', S.voidAmount);
            (r.warn || []).forEach(w => push('注意', w));
            blank();
        }
        if (which === 'all' || which === 'terminal') {
            push('■決済端末 日計（レジ側の集計）');
            push('日付', dateLabel(r.date));
            push('担当', r.closedBy || '');
            push('区分', '決済方法', 'ブランド', '売上件数', '売上金額', '返金件数', '返金金額', '差引金額', '端末日計金額（入力）', '差額（端末－レジ）');
            r.terminal.forEach(t => push(t.kind, t.name, t.brand, t.count, t.amount, t.retCount, t.retAmount, t.net,
                nz(t.terminalAmount), t.terminalAmount === null ? '' : t.terminalAmount - t.net));
            blank();
        }
        if (which === 'all' || which === 'items') {
            push('■部門別売上');
            push('日付', dateLabel(r.date));
            push('担当', r.closedBy || '');
            push('部門', '数量', '金額（税込）');
            r.genres.forEach(g => push(g.genre, g.qty, g.amount));
            blank();
            push('■商品別売上');
            push('部門', '商品名', '数量', '金額（税込）');
            r.items.forEach(i => push(i.genre, i.name, i.qty, i.amount));
            blank();
        }
        return out;
    }
    function csvText(r, which) {
        return csvRows(r, which).map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
    }
    const CSV_NAME = { all: '日報', settle: '精算', terminal: '決済端末日計', items: '部門別商品別' };
    function downloadBlob(blob, name) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    }
    function downloadCSV(r, which) {
        const blob = new Blob(['\ufeff' + csvText(r, which)], { type: 'text/csv;charset=utf-8' });
        downloadBlob(blob, CSV_NAME[which] + '_' + r.date + '.csv');
    }

    // ---------- Excel（xlsx） ----------
    // 列の幅・桁区切り・シート分けが付くので、CSVより見やすい。SheetJS(XLSX)は index.html で読み込み済み。
    function strWidth(v) {
        let w = 0;
        String(v).split('').forEach(ch => { w += /[\u0000-\u00ff\uff61-\uff9f]/.test(ch) ? 1 : 2; });
        return w;
    }
    function sheetOf(rows) {
        const ws = XLSX.utils.aoa_to_sheet(rows);
        const widths = [];
        rows.forEach(row => {
            if (row.length < 2) return;     // 見出し行（■…）は幅の計算に入れない
            row.forEach((v, i) => {
                if (v === null || v === undefined || v === '') return;
                const w = strWidth(typeof v === 'number' ? v.toLocaleString() : v) + 2;
                if (!widths[i] || w > widths[i]) widths[i] = w;
            });
        });
        ws['!cols'] = widths.map(w => ({ wch: Math.min(Math.max(w || 8, 8), 46) }));
        Object.keys(ws).forEach(a => { if (a[0] !== '!' && ws[a].t === 'n') ws[a].z = '#,##0'; });
        return ws;
    }
    function xlsxBlob(r) {
        if (typeof XLSX === 'undefined') return null;
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, sheetOf(csvRows(r, 'settle')), '精算レシート');
            XLSX.utils.book_append_sheet(wb, sheetOf(csvRows(r, 'terminal')), '決済端末日計');
            XLSX.utils.book_append_sheet(wb, sheetOf(csvRows(r, 'items')), '部門別・商品別');
            const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
            return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }
    function downloadXlsx(r) {
        try {
            const b = xlsxBlob(r);
            if (b) downloadBlob(b, '日報_' + r.date + '.xlsx');
            return !!b;
        } catch (e) { console.warn('Excelの作成に失敗しました:', e); return false; }
    }
    // Excelが作れない時（オフラインでライブラリが読めない等）は、CSVで代わりに保存する
    function downloadBook(r) { if (!downloadXlsx(r)) downloadCSV(r, 'all'); }

    // ---------- レシート（HTML） ----------
    const P = 'html:root body div.drs-receipt';
    const RECEIPT_CSS = [
        [P, 'width:380px;box-sizing:border-box;padding:18px 18px 22px;background:#fff!important;color:#111!important;font-family:"Noto Sans JP","Hiragino Sans","Yu Gothic",sans-serif;font-size:14px;line-height:1.55;'],
        [P + ' *', 'color:#111!important;background:transparent!important;border-color:#999!important;box-sizing:border-box;'],
        [P + ' .t', 'text-align:center;font-size:20px;font-weight:800;letter-spacing:.12em;margin:0 0 4px;'],
        [P + ' .s', 'text-align:center;font-size:12px;'],
        [P + ' .h', 'font-weight:800;margin:14px 0 4px;border-bottom:2px solid #111;padding-bottom:2px;'],
        [P + ' .r', 'display:flex;justify-content:space-between;gap:10px;border-bottom:1px dotted #bbb;padding:1px 0;'],
        [P + ' .r span:last-child', 'text-align:right;white-space:nowrap;'],
        [P + ' .r.i', 'padding-left:14px;font-size:13px;'],
        [P + ' .r.b', 'font-weight:800;'],
        [P + ' .r.neg span', 'color:#c62828!important;'],
        [P + ' .r.pos span', 'color:#1565c0!important;'],
        [P + ' .r.ok span', 'color:#2e7d32!important;'],
        [P + ' .n', 'font-size:11px;margin-top:10px;']
    ].map(x => x[0] + '{' + x[1] + '}').join('\n');

    const row = (l, v, cls) => '<div class="r ' + (cls || '') + '"><span>' + esc(l) + '</span><span>' + esc(v) + '</span></div>';
    function head(r, title) {
        const t = r.closedAt ? timeLabelOf(new Date(r.closedAt)) : '';
        return '<div class="t">' + esc(title) + '</div><div class="s">' + esc(dateLabel(r.date)) + (t ? '　締め ' + esc(t.slice(11)) : '') +
            (r.closedBy ? '　担当 ' + esc(r.closedBy) : '') + '</div>' +
            (r.rebuilt ? '<div class="s">※履歴から再集計（現金の実査データなし）</div>' : '');
    }
    function settleHTML(r) {
        const S = r.sales, C = r.cash;
        let h = head(r, '精算レシート');
        h += '<div class="h">売上</div>' +
            row('総売上高（税込・値引前）', yen(S.gross)) +
            row('値引合計', yen(-S.discount)) +
            row('返品合計', yen(-S.retAmount)) +
            row('純売上高（税込）', yen(S.net), 'b') +
            row('うち消費税額', yen(S.taxTotal), 'i') +
            row('純売上高（税抜）', yen(S.netExTax), 'i');
        h += '<div class="h">税率ごとの内訳</div>' +
            row('10% 対象額（税込）', yen(r.tax[10].incl)) + row('10% 対象額（税抜）', yen(r.tax[10].excl), 'i') + row('10% 消費税額', yen(r.tax[10].tax), 'i') +
            row('8%（軽減）対象額（税込）', yen(r.tax[8].incl)) + row('8% 対象額（税抜）', yen(r.tax[8].excl), 'i') + row('8% 消費税額', yen(r.tax[8].tax), 'i');
        if (r.tax[0].incl) h += row('非課税・免税 対象額', yen(r.tax[0].incl));
        h += '<div class="h">決済方法別の売上（返金控除後）</div>';
        KIND_ORDER.forEach(k => {
            const ps = r.pay.filter(p => p.kind === k);
            if (!ps.length && ['現金', 'クレジットカード', '電子マネー', 'QRコード決済'].indexOf(k) < 0) return;
            const tot = ps.reduce((a, p) => a + p.net, 0), cnt = ps.reduce((a, p) => a + p.count, 0);
            h += row(k + '（' + cnt + '件）', yen(tot), 'b');
            if (ps.length > 1 || (ps.length === 1 && ps[0].name !== k)) ps.forEach(p => { h += row(p.name + '（' + p.count + '件）', yen(p.net), 'i'); });
        });
        h += '<div class="h">現金在高</div>';
        h += row('準備金（釣銭）', C.start === null ? '記録なし' : yen(C.start));
        h += row('現金売上（返金控除後）', yen(C.net));
        h += row('現金在高（理論値）', C.theory === null ? '—' : yen(C.theory), 'b');
        h += row('実際に数えた現金', C.counted === null ? '記録なし' : yen(C.counted));
        if (C.diff !== null) {
            h += row('過不足', C.diff === 0 ? '± ¥0' : (C.diff > 0 ? '+' : '-') + '¥' + Math.abs(C.diff).toLocaleString() + (C.diff > 0 ? '（過剰）' : '（不足）'),
                'b ' + (C.diff === 0 ? 'ok' : (C.diff > 0 ? 'pos' : 'neg')));
        }
        if (C.counts) DENOMS.forEach(d => { if (C.counts[d]) h += row(d.toLocaleString() + '円 × ' + C.counts[d] + '枚', yen(d * C.counts[d]), 'i'); });
        h += '<div class="h">客数・客単価・取引件数</div>' +
            row('取引件数', S.count + '件') + row('客数（1会計＝1人）', S.customers + '人') + row('客単価（純売上÷客数）', yen(S.avg)) +
            row('返品', S.retCount + '件　' + yen(-S.retAmount), S.retCount ? 'neg' : '') +
            row('取消', S.voidCount + '件　' + yen(-S.voidAmount), S.voidCount ? 'neg' : '');
        (r.warn || []).forEach(w => { h += '<div class="n">※' + esc(w) + '</div>'; });
        return h;
    }
    function terminalHTML(r) {
        let h = head(r, '決済端末 日計（レジ側）');
        if (!r.terminal.length) return h + '<div class="h">キャッシュレス決済</div><div class="n">この日のキャッシュレス決済はありません。</div>';
        let sum = 0, cnt = 0;
        KIND_ORDER.forEach(k => {
            const ts = r.terminal.filter(t => t.kind === k);
            if (!ts.length) return;
            h += '<div class="h">' + esc(k) + '</div>';
            ts.forEach(t => {
                const label = t.name + (t.brand ? '／' + t.brand : '');
                h += row(label + '　' + t.count + '件', yen(t.amount));
                if (t.retCount) h += row('返金　' + t.retCount + '件', yen(-t.retAmount), 'i neg');
                h += row('差引合計', yen(t.net), 'i b');
                if (t.terminalAmount !== null) {
                    const d = t.terminalAmount - t.net;
                    h += row('端末日計（入力）', yen(t.terminalAmount), 'i');
                    h += row('照合', d === 0 ? '一致' : '差額 ' + (d > 0 ? '+' : '-') + '¥' + Math.abs(d).toLocaleString(), 'i b ' + (d === 0 ? 'ok' : 'neg'));
                }
                sum += t.net; cnt += t.count;
            });
        });
        h += '<div class="h">キャッシュレス合計</div>' + row('件数', cnt + '件') + row('差引合計', yen(sum), 'b');
        h += '<div class="n">※レジ側の集計です。端末の日計（集計）レシートの金額と見比べて、一致を確認してください。</div>';
        return h;
    }
    function itemsHTML(r) {
        let h = head(r, '部門別・商品別 売上');
        h += '<div class="h">部門別（税込）</div>';
        if (!r.genres.length) h += '<div class="n">この日の商品明細はありません。</div>';
        r.genres.forEach(g => { h += row(g.genre + '　' + g.qty + '点', yen(g.amount)); });
        h += '<div class="h">商品別（税込）</div>';
        let last = null;
        r.items.forEach(i => {
            if (i.genre !== last) { h += '<div class="r b"><span>【' + esc(i.genre) + '】</span><span></span></div>'; last = i.genre; }
            h += row(i.name + ' × ' + i.qty, yen(i.amount), 'i');
        });
        h += '<div class="n">※値引きは「値引き/その他」の行（マイナス）として入っています。部門別の合計は、値引き後・返品控除後の売上（税込・ポイント利用前）です。</div>';
        return h;
    }
    const RECEIPTS = {
        settle: { label: '精算レシート', html: settleHTML, file: '精算レシート' },
        terminal: { label: '決済端末日計', html: terminalHTML, file: '決済端末日計レシート' },
        items: { label: '部門・商品別', html: itemsHTML, file: '部門別商品別レシート' }
    };
    function receiptEl(r, which) {
        const el = document.createElement('div');
        el.className = 'drs-receipt';
        el.innerHTML = RECEIPTS[which].html(r);
        return el;
    }

    // ---------- レシート（写真PNG） ----------
    function renderPng(r, which) {
        return new Promise((resolve, reject) => {
            if (typeof html2canvas === 'undefined') { reject(new Error('html2canvas が読み込まれていません')); return; }
            const host = document.createElement('div');
            host.style.cssText = 'position:fixed;left:-10000px;top:0;background:#fff;z-index:-1;';
            const el = receiptEl(r, which);
            host.appendChild(el);
            document.body.appendChild(host);
            html2canvas(el, {
                scale: 2, backgroundColor: '#ffffff', useCORS: true,
                onclone: doc => {
                    // 夜間モードの色が写り込まないようにする（精算レシートPNGと同じ考え方）
                    try {
                        ['pos-night-mode', 'pos-light-mode', 'pos-nm-scanning'].forEach(k => doc.documentElement.classList.remove(k));
                        const st = doc.getElementById('night-mode-style'); if (st) st.remove();
                    } catch (e) { /* 無視 */ }
                }
            }).then(c => { host.remove(); resolve(c); }).catch(e => { host.remove(); reject(e); });
        });
    }
    function downloadPng(r, which) {
        return renderPng(r, which).then(c => new Promise(res => {
            c.toBlob(b => { if (b) downloadBlob(b, RECEIPTS[which].file + '_' + r.date + '.png'); res(); }, 'image/png');
        }));
    }
    // ---------- フォルダにまとめて保存 ----------
    // 保存フォルダを選んである時：その中に毎回新しい「haru日報日付_担当」フォルダを作って保存
    // 選んでいない・使えない時：同じ中身のフォルダが入ったZIPを1つダウンロード
    const ROOT = 'haru日報';
    const safeName = s => String(s).replace(/[\\\/:*?"<>|]/g, '_').replace(/[. ]+$/, '');
    const folderOf = r => ROOT + r.date + (r.closedBy ? '_' + safeName(r.closedBy) : '');

    function savedHandle() {
        return (typeof receiptDirectoryHandle !== 'undefined' && receiptDirectoryHandle) ||
            (typeof savedDirectoryHandle !== 'undefined' && savedDirectoryHandle) || null;
    }
    // 許可の確認は、ボタンを押した直後でないと出せないので、保存処理の一番最初に呼ぶ
    async function getDir() {
        const h = savedHandle();
        if (!h) return null;
        try {
            if (await h.queryPermission({ mode: 'readwrite' }) === 'granted') return h;
            if (await h.requestPermission({ mode: 'readwrite' }) === 'granted') return h;
        } catch (e) { console.warn('保存フォルダを使えません:', e); }
        return null;
    }
    async function chooseFolder() {
        if (!window.showDirectoryPicker) { toast('このブラウザはフォルダ指定に対応していないので、ZIPでダウンロードします'); return; }
        try {
            const h = await window.showDirectoryPicker({ mode: 'readwrite' });
            receiptDirectoryHandle = savedDirectoryHandle = h;
            if (typeof saveHandleToIndexedDB === 'function') saveHandleToIndexedDB(h);
            toast('保存フォルダを「' + h.name + '」にしました');
        } catch (e) { /* 選ぶのをやめた */ }
    }
    // 同じ名前のフォルダがもうある時は、上書きせずに _2、_3 … の新しいフォルダにする
    async function newFolderName(dir, base) {
        for (let i = 1; ; i++) {
            const name = i === 1 ? base : base + '_' + i;
            try { await dir.getDirectoryHandle(name); }
            catch (e) {
                if (e.name === 'NotFoundError') return name;
                if (e.name !== 'TypeMismatchError') throw e;
            }
        }
    }
    async function writeFiles(dir, files) {
        const folders = {};
        for (const f of files) {
            const [folder, name] = f.path.split('/');
            if (!folders[folder]) folders[folder] = await dir.getDirectoryHandle(await newFolderName(dir, folder), { create: true });
            const w = await (await folders[folder].getFileHandle(name, { create: true })).createWritable();
            await w.write(f.blob);
            await w.close();
        }
    }

    // 圧縮なしのZIPを作る（外部ライブラリ不要なので、オフラインでも動く）
    const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
    async function makeZip(files) {
        const enc = new TextEncoder(), body = [], central = [];
        const now = new Date();
        const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
        const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
        let offset = 0, centralSize = 0;
        for (const f of files) {
            const data = new Uint8Array(await f.blob.arrayBuffer());
            const name = enc.encode(f.path);
            let c = 0xffffffff;
            for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 255] ^ (c >>> 8);
            c = (c ^ 0xffffffff) >>> 0;
            const local = new DataView(new ArrayBuffer(30));
            [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [10, time, 2], [12, date, 2], [14, c, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2]]
                .forEach(x => local[x[2] === 4 ? 'setUint32' : 'setUint16'](x[0], x[1], true));
            const cen = new DataView(new ArrayBuffer(46));
            [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [12, time, 2], [14, date, 2], [16, c, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [42, offset, 4]]
                .forEach(x => cen[x[2] === 4 ? 'setUint32' : 'setUint16'](x[0], x[1], true));
            body.push(local.buffer, name, data);
            central.push(cen.buffer, name);
            offset += 30 + name.length + data.length;
            centralSize += 46 + name.length;
        }
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true);
        end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
        end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
        return new Blob(body.concat(central, [end.buffer]), { type: 'application/zip' });
    }

    // 1件分の日報ファイル（Excel＋レシート写真3枚）を作る
    async function reportFiles(r) {
        const base = folderOf(r) + '/', files = [];
        let book = null;
        try { book = xlsxBlob(r); } catch (e) { console.warn('Excelの作成に失敗しました:', e); }
        if (book) files.push({ path: base + '日報_' + r.date + '.xlsx', blob: book });
        else files.push({ path: base + '日報_' + r.date + '.csv', blob: new Blob(['\ufeff' + csvText(r, 'all')], { type: 'text/csv;charset=utf-8' }) });
        for (const w of Object.keys(RECEIPTS)) {
            try {
                const c = await renderPng(r, w);
                const b = await new Promise(res => c.toBlob(res, 'image/png'));
                if (b) files.push({ path: base + RECEIPTS[w].file + '_' + r.date + '.png', blob: b });
            } catch (e) { console.warn('レシート写真の作成に失敗しました:', e); }
        }
        return files;
    }
    async function deliver(dirPromise, files, zipName) {
        const dir = await dirPromise;
        if (dir) {
            try { await writeFiles(dir, files); toast('「' + dir.name + '」の中にフォルダを作って保存しました'); return; }
            catch (e) { console.warn('フォルダに書き込めないので、ZIPにします:', e); }
        }
        downloadBlob(await makeZip(files), zipName);
        toast('「' + zipName + '」をダウンロードしました');
    }
    function toast(text) {
        let t = document.getElementById('drs-toast');
        if (!t) {
            t = document.createElement('div');
            t.id = 'drs-toast';
            t.style.cssText = 'position:fixed;left:50%;top:16px;transform:translateX(-50%);z-index:2147483000;background:#1b5e20;color:#fff;padding:10px 18px;border-radius:8px;font-size:15px;max-width:92vw;';
            document.body.appendChild(t);
        }
        t.textContent = text;
        t.style.display = 'block';
        clearTimeout(t._timer);
        t._timer = setTimeout(() => { t.style.display = 'none'; }, 6000);
    }
    function saveOne(r) {
        const dir = getDir();
        toast('日報を作っています…');
        return reportFiles(r).then(files => deliver(dir, files, folderOf(r) + '.zip'))
            .catch(e => { console.warn(e); toast('日報の保存に失敗しました'); });
    }
    let savingAll = false;
    async function saveAllPast() {
        if (savingAll) return;
        savingAll = true;
        try {
            const dirPromise = getDir();
            const reports = loadReports(), values = [];
            availableDates().forEach(d => {
                const day = reports[d.key];
                if (d.saved && day && day.byStaff) Object.keys(day.byStaff).forEach(n => values.push(d.key + '|' + n));
                else values.push(d.key);
            });
            if (!values.length) { toast('保存できる日報がまだありません'); return; }
            const files = [];
            for (let i = 0; i < values.length; i++) {
                const msg = '過去の日報を作っています… ' + (i + 1) + ' / ' + values.length;
                setMsg(msg); toast(msg);
                (await reportFiles(reportFor(values[i]))).forEach(f => files.push(f));
            }
            await deliver(dirPromise, files, ROOT + 'まとめ_' + dateKeyOf(new Date()) + '.zip');
            setMsg('全部の日報を保存しました');
        } catch (e) { console.warn(e); toast('まとめて保存に失敗しました'); }
        finally { savingAll = false; }
    }

    // ---------- 業務終了時（sales-mgmt.js の performCloseBusiness から呼ばれる） ----------
    // 「レジ締レシート」の画像は bundle.js 側で作るので、できあがったら受け取って同じフォルダに入れる
    let closeShotResolve = null;
    window.dailyReportAddCloseShot = function (blob) {
        if (!closeShotResolve) return false;
        closeShotResolve(blob);
        closeShotResolve = null;
        return true;
    };
    // ---------- 業務終了時（sales-mgmt.js の performCloseBusiness から呼ばれる） ----------
    window.dailyReportOnClose = function (diff) {
        const now = new Date();
        const key = dateKeyOf(now);
        const o = currentOpt();
        o.closedAt = now.toISOString();
        o.closedBy = (typeof activeClerkName !== 'undefined' && activeClerkName) ? activeClerkName : '';
        if (typeof diff === 'number' && o.counted !== undefined) o.diff = diff;
        const r = buildReport(key, o);
        saveReport(r);
if (localStorage.getItem('pos_daily_report_auto_save') === '0') {
closeShotResolve = () => {};   // レジ締レシートの画像も保存しない
if (window.haruReportBusy) window.haruReportBusy(false);
return;
}
        const dir = getDir();
        const shot = new Promise(resolve => {
            closeShotResolve = resolve;
            setTimeout(() => resolve(null), 20000);   // 画像が作れなくても、日報は保存する
        });
        toast('日報を作っています…このまま少し待ってください');
        Promise.all([reportFiles(r), shot]).then(x => {
            const files = x[0];
            if (x[1]) files.push({ path: folderOf(r) + '/レジ締レシート_' + r.date + '.png', blob: x[1] });
            return deliver(dir, files, folderOf(r) + '.zip');
        }).catch(e => { console.warn('日報の保存に失敗しました:', e); toast('日報の保存に失敗しました。「過去の日報・再発行」から保存してください'); }).finally(() => { if (window.haruReportBusy) window.haruReportBusy(false); });
    };

    // ---------- 画面（売上管理画面のパネル／再発行ウィンドウ） ----------
    function injectStyle() {
        if (document.getElementById('daily-report-style')) return;
        const st = document.createElement('style');
        st.id = 'daily-report-style';
        st.textContent = RECEIPT_CSS + `
#daily-report-panel{margin-top:20px;background:#e8f5e9;padding:20px;border-radius:8px;border:1px solid #a5d6a7;}
#daily-report-panel h3{margin:0 0 4px 0;color:#1b5e20;}
#daily-report-panel .drs-note{font-size:12px;color:#666;margin:0 0 12px 0;}
#daily-report-panel .drs-btns{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;}
.drs-btn{padding:11px 16px;font-size:15px;font-weight:700;border:none;border-radius:6px;background:#2e7d32;color:#fff;cursor:pointer;}
.drs-btn.sub{background:#546e7a;}
.drs-btn.gray{background:#e0e0e0;color:#333;}
#daily-report-panel .drs-term-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 0;border-bottom:1px dashed #a5d6a7;color:#222;}
#daily-report-panel .drs-term-row .lb{flex:1 1 150px;font-weight:700;}
#daily-report-panel .drs-term-row input{width:130px;padding:6px 8px;font-size:16px;text-align:right;}
#daily-report-panel .drs-term-row .df{min-width:110px;text-align:right;font-weight:700;}
#drs-modal{display:none;position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.6);align-items:center;justify-content:center;}
#drs-modal .drs-box{background:#fff;color:#222;width:min(96vw,520px);max-height:94vh;max-height:94dvh;border-radius:10px;display:flex;flex-direction:column;padding:14px 14px 12px;box-sizing:border-box;}
#drs-modal .drs-top{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-size:17px;}
#drs-modal select{width:100%;padding:8px;font-size:16px;margin-bottom:6px;}
#drs-modal .drs-tabs{display:flex;gap:6px;margin:6px 0;}
#drs-modal .drs-tabs button{flex:1;padding:8px 4px;font-size:14px;border:1px solid #bbb;background:#f5f5f5;color:#222;border-radius:6px;cursor:pointer;}
#drs-modal .drs-tabs button.on{background:#2e7d32;color:#fff;border-color:#2e7d32;}
#drs-modal .drs-view{overflow:auto;flex:1 1 auto;background:#eee;border-radius:6px;padding:8px;min-height:120px;}
#drs-modal .drs-view .drs-receipt{margin:0 auto;box-shadow:0 1px 6px rgba(0,0,0,.25);}
#drs-modal .drs-acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;}
#drs-modal .drs-acts .drs-btn{flex:1 1 45%;padding:10px 8px;font-size:14px;}
#drs-modal .drs-msg{font-size:12px;color:#555;min-height:16px;}
`;
        document.head.appendChild(st);
    }

    let termTimer = null;
    function refreshTerminalRows() {
        clearTimeout(termTimer);
        termTimer = setTimeout(() => {
            const box = document.getElementById('drs-term-rows');
            if (!box) return;
            const rc = document.getElementById('drs-refund-count');
            if (rc) {
                const tk = dateKeyOf(new Date());
                const n = loadRefundLog().filter(e => { const d = new Date(e.refundedAt); return !isNaN(d.getTime()) && dateKeyOf(d) === tk; }).length;
                rc.textContent = '本日の返金の控え：' + n + '件（返金すると、日報の返品に入ります）';
            }
            const r = buildReport(dateKeyOf(new Date()), { terminalVals: termVals });
            const sig = r.terminal.map(t => t.key + ':' + t.net).join('|');
            if (box.getAttribute('data-sig') === sig) return;
            box.setAttribute('data-sig', sig);
            if (!r.terminal.length) { box.innerHTML = '<div class="drs-note">本日のキャッシュレス決済はまだありません。</div>'; return; }
            box.innerHTML = '';
            r.terminal.forEach(t => {
                const d = document.createElement('div');
                d.className = 'drs-term-row';
                d.innerHTML = '<span class="lb">' + esc(t.key) + '<br><small style="font-weight:400">レジ側 ' + esc(yen(t.net)) + '（' + t.count + '件）</small></span>' +
                    '<input type="number" inputmode="numeric" placeholder="端末の日計金額"><span class="df"></span>';
                const inp = d.querySelector('input'), df = d.querySelector('.df');
                const upd = () => {
                    const v = inp.value;
                    termVals[t.key] = v;
                    if (v === '') { df.textContent = ''; return; }
                    const diff = Math.round(num(v)) - t.net;
                    df.textContent = diff === 0 ? '✔ 一致' : '差額 ' + (diff > 0 ? '+' : '-') + '¥' + Math.abs(diff).toLocaleString();
                    df.style.color = diff === 0 ? '#2e7d32' : '#d32f2f';
                };
                if (termVals[t.key] !== undefined) inp.value = termVals[t.key];
                inp.addEventListener('input', upd);
                upd();
                box.appendChild(d);
            });
        }, 150);
    }

    function buildPanel() {
        const screen = document.getElementById('sales-mgmt-screen');
        if (!screen || document.getElementById('daily-report-panel')) return !!screen;
        const p = document.createElement('section');
        p.id = 'daily-report-panel';
        p.setAttribute('data-html2canvas-ignore', 'true');   // 精算レシートの写真には写さない
        p.innerHTML =
            '<h3>📑 日報・レシート（CSV／写真）</h3>' +
'<label style="display:flex;align-items:center;gap:8px;font-weight:700;color:#222;margin:6px 0"><input type="checkbox" id="drs-auto-save" style="width:20px;height:20px">業務終了のときに日報を保存する</label>' +
            '<p class="drs-note">「本日の業務を終了」すると、日報（Excel）とレシート写真が、1つのフォルダにまとめて自動保存されます。あとからいつでも再発行できます。</p>' +
            '<p class="drs-note" id="drs-refund-count"></p>' +
            '<div style="font-weight:700;margin:6px 0 2px;color:#222">決済端末の日計と照合（任意）</div>' +
            '<p class="drs-note">端末の日計（集計）レシートの金額を入れると、レジ側の売上と合っているか確認できます。</p>' +
            '<div id="drs-term-rows"></div>' +
            '<div class="drs-btns">' +
            '<button class="drs-btn sub" id="drs-open">🗂 過去の日報・再発行</button>' +
            '<button class="drs-btn sub" id="drs-folder-panel">📁 保存フォルダを選ぶ</button>' +
            '</div>';
        screen.appendChild(p);
const auto = document.getElementById('drs-auto-save');
auto.checked = localStorage.getItem('pos_daily_report_auto_save') !== '0';
auto.onchange = () => localStorage.setItem('pos_daily_report_auto_save', auto.checked ? '1' : '0');
        document.getElementById('drs-open').onclick = () => openModal();
        document.getElementById('drs-folder-panel').onclick = chooseFolder;
        refreshTerminalRows();
        return true;
    }

    // ----- 再発行ウィンドウ -----
    let curWhich = 'settle';
    function buildModal() {
        if (document.getElementById('drs-modal')) return;
        const m = document.createElement('div');
        m.id = 'drs-modal';
        m.innerHTML =
            '<div class="drs-box">' +
            '<div class="drs-top"><b>📑 日報・レシート再発行</b><button class="drs-btn gray" id="drs-x" style="padding:6px 12px">✕ 閉じる</button></div>' +
            '<select id="drs-date"></select>' +
            '<div class="drs-msg" id="drs-status"></div>' +
            '<div class="drs-tabs" id="drs-tabs"></div>' +
            '<div class="drs-view" id="drs-view"></div>' +
            '<div class="drs-acts">' +
            '<button class="drs-btn" id="drs-png">📷 この写真を保存</button>' +
            '<button class="drs-btn" id="drs-xlsx">📊 Excel（全シート）</button>' +
            '<button class="drs-btn sub" id="drs-csv">📄 この分のCSV</button>' +
            '<button class="drs-btn sub" id="drs-csv-all">📄 全部入りCSV</button>' +
            '<button class="drs-btn sub" id="drs-all">📦 この日をフォルダで保存</button>' +
            '<button class="drs-btn" id="drs-past">🗃 過去の日報を全部保存</button>' +
            '<button class="drs-btn sub" id="drs-folder">📁 保存フォルダを選ぶ</button>' +
            '</div></div>';
        document.body.appendChild(m);
        const tabs = document.getElementById('drs-tabs');
        Object.keys(RECEIPTS).forEach(w => {
            const b = document.createElement('button');
            b.textContent = RECEIPTS[w].label; b.setAttribute('data-w', w);
            b.onclick = () => { curWhich = w; renderView(); };
            tabs.appendChild(b);
        });
        m.addEventListener('click', e => { if (e.target === m) closeModal(); });
        document.getElementById('drs-x').onclick = closeModal;
        document.getElementById('drs-date').onchange = renderView;
        const sel = () => reportFor(document.getElementById('drs-date').value);
        document.getElementById('drs-png').onclick = () => { const r = sel(); if (r) downloadPng(r, curWhich).catch(e => setMsg('写真の保存に失敗しました：' + e.message)); };
        document.getElementById('drs-xlsx').onclick = () => { const r = sel(); if (r) downloadBook(r); };
        document.getElementById('drs-csv').onclick = () => { const r = sel(); if (r) downloadCSV(r, curWhich); };
        document.getElementById('drs-csv-all').onclick = () => { const r = sel(); if (r) downloadCSV(r, 'all'); };
        document.getElementById('drs-all').onclick = () => { const r = sel(); if (r) saveOne(r); };
        document.getElementById('drs-past').onclick = saveAllPast;
        document.getElementById('drs-folder').onclick = chooseFolder;
        document.addEventListener('keydown', e => { if (e.key === 'Escape' && m.style.display === 'flex') closeModal(); });
    }
    function setMsg(t) { const el = document.getElementById('drs-status'); if (el) el.textContent = t; }
    function renderView() {
        const selEl = document.getElementById('drs-date');
        const view = document.getElementById('drs-view');
        document.querySelectorAll('#drs-tabs button').forEach(b => b.classList.toggle('on', b.getAttribute('data-w') === curWhich));
        if (!selEl || !selEl.value) { view.innerHTML = '<div style="padding:20px;color:#666">再発行できる日報がまだありません。</div>'; setMsg(''); return; }
        const r = reportFor(selEl.value);
        setMsg(r.rebuilt ? '※この日は終了時の記録がないため、売上履歴から再集計しています（現金の実査データは入りません）。' : '終了時に保存した内容です。');
        view.innerHTML = '';
        view.appendChild(receiptEl(r, curWhich));
    }
    function openModal() {
        buildModal();
        const ds = availableDates();
        const sel = document.getElementById('drs-date');
        const reports = loadReports();
        const option = (value, text) => '<option value="' + esc(value) + '">' + esc(text) + '</option>';
        sel.innerHTML = ds.map(d => {
            const day = reports[d.key];
            if (!d.saved || !day) return option(d.key, dateLabel(d.key) + '　（履歴から再集計）');
            const staff = day.byStaff || { [day.closedBy || '担当なし']: day };
            return Object.keys(staff).map(n => option(d.key + '|' + n, dateLabel(d.key) + '　（終了時の記録）　担当 ' + n)).join('');
        }).join('');
        document.getElementById('drs-modal').style.display = 'flex';
        renderView();
    }
    function closeModal() { const m = document.getElementById('drs-modal'); if (m) m.style.display = 'none'; }
    window.openDailyReportModal = openModal;

    // 「本日の業務を終了しました」画面にも再発行ボタンを置く（終了後はこの画面しか見えないため）
    function addOverlayButton() {
        const ov = document.getElementById('business-closed-overlay');
        if (!ov || document.getElementById('drs-overlay-btn')) return !!ov;
        const b = document.createElement('button');
        b.id = 'drs-overlay-btn';
        b.textContent = '📑 日報・レシートを再発行';
        b.style.cssText = 'position:absolute;bottom:30px;left:30px;padding:15px 24px;font-size:18px;font-weight:700;background:#2e7d32;color:#fff;border:none;border-radius:8px;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,.4)';
        b.onclick = () => openModal();
        ov.appendChild(b);
        // スマホでは2つのボタンを縦に並べる（右下の時計とも重ならない高さにする）
        const st = document.createElement('style');
        st.textContent = '@media (max-width: 600px) {'
            + '#business-closed-overlay h1 { font-size: 8vw !important; }'
            + '#business-closed-overlay p { padding: 0 16px; }'
            + '#business-closed-overlay button.hs-096, #drs-overlay-btn { left: 16px !important; right: 16px !important; }'
            + '#business-closed-overlay button.hs-096 { bottom: calc(64px + env(safe-area-inset-bottom, 0px)) !important; }'
            + '#drs-overlay-btn { bottom: calc(136px + env(safe-area-inset-bottom, 0px)) !important; }'
            + '}';
        document.head.appendChild(st);
        return true;
    }

    function init() {
        injectStyle();
        let tries = 0;
        (function setup() {
            const a = buildPanel(), b = addOverlayButton();
            if ((!a || !b) && tries++ < 20) setTimeout(setup, 500);
        })();
        // 売上管理画面の再計算のたびに、決済端末の照合欄を最新にする
        if (typeof window.calculateSystemTotals === 'function' && !window.calculateSystemTotals.__drs) {
            const orig = window.calculateSystemTotals;
            window.calculateSystemTotals = function () {
                const res = orig.apply(this, arguments);
                try { refreshTerminalRows(); } catch (e) { /* 無視 */ }
                return res;
            };
            window.calculateSystemTotals.__drs = true;
        }
    }
    if (typeof document !== 'undefined' && document.addEventListener) {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
    }

    window.__drs = { makeZip: makeZip, downloadXlsx: downloadXlsx, buildReport: buildReport, csvText: csvText, payKind: payKind, settleHTML: settleHTML, terminalHTML: terminalHTML, itemsHTML: itemsHTML };
})();
