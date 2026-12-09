// ==========================================
// timecard-reminder-system.js
// ------------------------------------------
// 出勤・退勤の打刻忘れをお知らせする。
//   ・今日の出勤の打刻がまだ無い → 「出勤しますか？」と聞いて、「はい」なら自動で打刻する
//   ・過去の日に、出勤だけ打刻して退勤が無い（直近14日分）→ お知らせのみ（正しい退勤時刻は分からないため、自動では打刻しない）
// タイミング：担当者ログイン直後、担当者の切り替え直後、画面を開き直して
//            ログイン済みだった時。
// 同じ担当者・同じ日・同じ種類のお知らせは、ブラウザを閉じるまでの間に1回だけ出す
// （何度も出てうるさくならないように）。
//
// 打刻データ（pos_timecard）を読むだけで、書き換えはしない。
// 担当者ログインの login() をフックする方式（他の追加機能ファイルと同じ）。
// index_min.html の一番最後で読み込むこと。
// ==========================================
(function timecardReminder() {
    'use strict';
    if (window.__timecardReminderLoaded) return;
    window.__timecardReminderLoaded = true;

    var LOOKBACK_DAYS = 14;   // 退勤の打ち忘れを探す日数

    function getRecords() {
        try { return JSON.parse(localStorage.getItem('pos_timecard') || '[]') || []; } catch (e) { return []; }
    }
    function parseDate(str) {
        var d = new Date(str);
        return isNaN(d.getTime()) ? null : d;
    }
    function onceKey(name, type, date) { return 'pos_tc_remind_' + type + '_' + name + '_' + date; }
    function alreadyShown(name, type, date) {
        try { return sessionStorage.getItem(onceKey(name, type, date)) === '1'; } catch (e) { return false; }
    }
    function markShown(name, type, date) {
        try { sessionStorage.setItem(onceKey(name, type, date), '1'); } catch (e) { /* 無視 */ }
    }

    function notify(text, voice) {
        try { if (typeof playSound === 'function') playSound('error'); } catch (e) { /* 無視 */ }
        if (typeof showCustomConfirm === 'function') {
            showCustomConfirm(text, voice, function () {}, true);
        } else {
            alert(text);
        }
    }

    // 「はい」を押されたら、その担当者の出勤を自動で打刻する。
    // 打刻の本体（保存・他端末への同期など）は、タイムカード画面と同じ
    // handleTimecardStamp() をそのまま使う（担当者のバーコードを入れて呼ぶ）。
    function autoClockIn(clerkName) {
        var clerk = (typeof clerks !== 'undefined' && Array.isArray(clerks)) ? clerks.find(function (c) { return c && c.name === clerkName; }) : null;
        var input = document.getElementById('tc-barcode-input');
        if (!clerk || !clerk.barcode || !input || typeof handleTimecardStamp !== 'function') {
            notify(clerkName + ' さんの出勤を自動で打刻できませんでした。タイムカード管理から打刻してください。', 'しゅっきん を じどう で だこく できません でした');
            return;
        }
        var before = input.value;
        try {
            input.value = clerk.barcode;
            handleTimecardStamp('clockIn');
        } finally {
            input.value = before;
        }
        try { if (typeof speak === 'function') speak(clerkName + ' さん、 しゅっきん し まし た'); } catch (e) { /* 無視 */ }
    }

    function check(clerkName) {
        if (!clerkName) return;
        var records = getRecords().filter(function (r) { return r && r.clerkName === clerkName; });
        var now = new Date();
        var todayStr = now.toLocaleDateString('ja-JP');

        // ① 今日の出勤の打刻が無い
        var today = records.find(function (r) { return r.date === todayStr; });
        var needClockIn = (!today || !today.clockIn) && !alreadyShown(clerkName, 'in', todayStr);

        // ② 過去の日の退勤の打ち忘れ（出勤はあるのに退勤が無い）
        var missed = [];
        records.forEach(function (r) {
            if (!r.clockIn || r.clockOut || r.date === todayStr) return;
            var d = parseDate(r.date);
            if (!d) return;
            var diffDays = (now.getTime() - d.getTime()) / 86400000;
            if (diffDays > 0 && diffDays <= LOOKBACK_DAYS) missed.push(r);
        });
        var needMissedNotice = missed.length > 0 && !alreadyShown(clerkName, 'out', todayStr);

        var missedText = '';
        if (needMissedNotice) {
            missed.sort(function (a, b) { return (parseDate(b.date) || 0) - (parseDate(a.date) || 0); });
            var shown = missed.slice(0, 3).map(function (r) { return r.date; }).join('、');
            missedText = '※' + shown + (missed.length > 3 ? ' など' : '') + ' の「退勤」の打刻が抜けています（' + missed.length + '日分）。タイムカード管理で確認してください。';
            markShown(clerkName, 'out', todayStr);
        }

        if (needClockIn) {
            markShown(clerkName, 'in', todayStr);
            var q = clerkName + ' さん、出勤しますか？' + (missedText ? '\n' + missedText : '');
            try { if (typeof playSound === 'function') playSound('click'); } catch (e) { /* 無視 */ }
            if (typeof showCustomConfirm === 'function') {
                showCustomConfirm(q, clerkName + ' さん、 しゅっきん し ます か？', function (res) {
                    if (res) autoClockIn(clerkName);
                }, true);
            }
            return;
        }

        if (missedText) {
            notify(clerkName + ' さん、打刻のお知らせです。\n' + missedText, 'たいきん の だこく が ぬけ て いる ひ が あり ます');
        }
    }

    window.haruTimecardReminderCheck = check;

    // 担当者ログイン直後に確認する
    function hookLogin() {
        if (typeof window.login !== 'function') { setTimeout(hookLogin, 300); return; }
        if (window.login.__tcRemind) return;
        var original = window.login;
        var wrapped = function (name) {
            var result = original.apply(this, arguments);
            setTimeout(function () { check(name); }, 1200);
            return result;
        };
        wrapped.__tcRemind = true;
        window.login = wrapped;
    }
    hookLogin();

    // すでにログイン済みの状態で画面を開いた場合（再読み込みなど）
    window.addEventListener('load', function () {
        setTimeout(function () {
            try {
                if (typeof isLoggedIn === 'function' && isLoggedIn() && typeof getCurrentSession === 'function') {
                    var s = getCurrentSession();
                    if (s && s.user && s.user.name) check(s.user.name);
                }
            } catch (e) { /* 無視 */ }
        }, 2500);
    });
})();
