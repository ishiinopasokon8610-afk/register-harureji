// ==========================================
// timecard-sync-system.js
// ------------------------------------------
// 【直す不具合】タイムカードがパソコンとスマホの間で同期されない
//   （片方を閉じていて、開くと反映されていない）。
//
// 【原因】auth-system.js の打刻（saveTimecardData）は、この端末の localStorage に保存するだけで、
//   他の端末へ送る処理が無かった。
//
// 【直し方】firebase-sync-system.js の「channel」を使って、打刻のたびに他の端末へ送る。
//   ・保存のたびに、直近62日分のタイムカードを「timecard-sync」として送る
//     （firebase-sync-system.js は24時間分を残すので、閉じていた端末は開いた時に受け取れる）
//   ・画面を開いた時・ネットに戻った時・画面が前面に戻った時にも、自分の分を送る
//   ・受け取った側は「日付＋担当者」ごとに、出勤・休憩・退勤を項目単位で合体する
//     （同じ項目が違う値なら、あとから打刻した方を採用）。他の端末の打刻を消してしまうことは無い
//   ・全削除（clearAllTimecards）は、削除した時刻を送り、それより前の記録を他の端末でも消す
//   ・受け取った内容が自分の記録より少なかった時は、自分の分を返信して、全端末をそろえる
//
// 【注意】データ用コードが未設定の端末は、これまで通り同期されない。
//   24時間以上閉じていた端末は、他の端末の次の打刻（または開いた時の送信）で追いつく。
//
// auth-system.js は編集せず、後から読み込むフック方式。
// index_min.html の firebase-sync-system.js・auth-system.js より後ろ（一番最後でよい）で読み込むこと。
// ==========================================
(function timecardSync() {
    'use strict';
    if (window.__timecardSyncLoaded) return;
    window.__timecardSyncLoaded = true;

    var KEY = 'pos_timecard';
    var CLEARED_KEY = 'pos_timecard_cleared_at';
    var EVENT = 'timecard-sync';
    var RECENT_DAYS = 62;
    var FIELDS = ['clockIn', 'breakStart', 'breakEnd', 'clockOut'];
    var publishTimer = null;

    function readLocal() {
        try { return JSON.parse(localStorage.getItem(KEY) || '[]') || []; } catch (e) { return []; }
    }
    function writeLocal(list) {
        try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* 無視 */ }
    }
    function getClearedAt() {
        try { return Number(localStorage.getItem(CLEARED_KEY)) || 0; } catch (e) { return 0; }
    }
    function setClearedAt(t) {
        try { localStorage.setItem(CLEARED_KEY, String(t)); } catch (e) { /* 無視 */ }
    }
    function keyOf(r) { return (r.date || '') + '|' + (r.clerkName || ''); }

    function recentOnly(list) {
        var limit = Date.now() - RECENT_DAYS * 86400000;
        return list.filter(function (r) {
            var d = new Date(r.date);
            return isNaN(d.getTime()) || d.getTime() >= limit;
        });
    }

    // 2つの記録を、項目ごとに合体する（localを土台に、remoteの新しい・足りない項目を取り込む）
    function mergeRecord(local, remote) {
        var out = JSON.parse(JSON.stringify(local));
        out.ts = out.ts || {};
        var rts = remote.ts || {};
        FIELDS.forEach(function (f) {
            var lv = out[f], rv = remote[f];
            if (!rv) return;
            if (!lv) { out[f] = rv; out.ts[f] = rts[f] || 0; return; }
            if (lv !== rv && (rts[f] || 0) > (out.ts[f] || 0)) { out[f] = rv; out.ts[f] = rts[f]; }
        });
        return out;
    }

    function stable(list) {
        return JSON.stringify(list.slice().sort(function (a, b) { return keyOf(a) < keyOf(b) ? -1 : 1; }));
    }

    function mergeLists(localList, remoteList, clearedAt) {
        var map = {};
        localList.forEach(function (r) { if (r) map[keyOf(r)] = r; });
        remoteList.forEach(function (r) {
            if (!r || !r.date || !r.clerkName) return;
            if (clearedAt && Number(r.id) && Number(r.id) <= clearedAt) return;   // 全削除より前の記録は取り込まない
            var k = keyOf(r);
            map[k] = map[k] ? mergeRecord(map[k], r) : r;
        });
        var merged = Object.keys(map).map(function (k) { return map[k]; });
        // 日付の新しい順（auth-system.js の表示順＝新しい記録が先頭）
        merged.sort(function (a, b) {
            var da = new Date(a.date).getTime() || 0, db = new Date(b.date).getTime() || 0;
            return db - da;
        });
        return merged;
    }

    function ch() { return (typeof channel !== 'undefined' && channel && typeof channel.publish === 'function') ? channel : null; }

    function publishNow(extra) {
        var c = ch();
        if (!c) return;
        try {
            var payload = { records: recentOnly(readLocal()), clearedAt: getClearedAt(), at: Date.now() };
            if (extra) for (var k in extra) payload[k] = extra[k];
            c.publish(EVENT, payload);
        } catch (e) { console.warn('[timecard-sync] 送信に失敗しました:', e); }
    }
    function publishSoon() {
        clearTimeout(publishTimer);
        publishTimer = setTimeout(function () { publishNow(); }, 300);
    }

    function refreshScreen() {
        try {
            var s = document.getElementById('timecard-screen');
            if (s && s.classList.contains('active') && typeof renderTimecardTable === 'function') renderTimecardTable();
        } catch (e) { /* 無視 */ }
    }

    function onReceive(msg) {
        var data = msg && msg.data;
        if (!data) return;
        var changed = false;

        // 全削除の取り込み
        var remoteCleared = Number(data.clearedAt) || 0;
        if (remoteCleared > getClearedAt()) {
            setClearedAt(remoteCleared);
            var kept = readLocal().filter(function (r) { return !(Number(r.id) && Number(r.id) <= remoteCleared); });
            writeLocal(kept);
            changed = true;
        }

        var remote = Array.isArray(data.records) ? data.records : [];
        var local = readLocal();
        var merged = mergeLists(local, remote, getClearedAt());
        if (stable(merged) !== stable(local)) { writeLocal(merged); changed = true; }
        if (changed) refreshScreen();

        // こちらに、相手に無い内容があれば返信してそろえる（同じ内容になれば返信しないので往復は止まる）
        var remoteMerged = mergeLists(remote.slice(), recentOnly(merged), getClearedAt());
        if (stable(recentOnly(remoteMerged)) !== stable(remote.slice().filter(function (r) { return r && r.date && r.clerkName; }))) {
            publishSoon();
        }
    }

    /* ---------- 保存のたびに項目ごとの時刻を付けて、他の端末へ送る ---------- */
    function hookSave() {
        if (typeof window.saveTimecardData !== 'function') { setTimeout(hookSave, 300); return; }
        if (window.saveTimecardData.__tcSync) return;
        var original = window.saveTimecardData;
        var wrapped = function (data) {
            try {
                var old = {};
                readLocal().forEach(function (r) { old[keyOf(r)] = r; });
                (data || []).forEach(function (r) {
                    var o = old[keyOf(r)];
                    FIELDS.forEach(function (f) {
                        if ((o ? o[f] : null) !== r[f] && r[f]) { r.ts = r.ts || {}; r.ts[f] = Date.now(); }
                    });
                });
            } catch (e) { /* 時刻が付けられなくても保存は続ける */ }
            var result = original.apply(this, arguments);
            publishSoon();
            return result;
        };
        wrapped.__tcSync = true;
        window.saveTimecardData = wrapped;
    }
    hookSave();

    /* ---------- 全削除（localStorage.removeItem('pos_timecard')）を検知する ---------- */
    (function hookRemove() {
        try {
            var proto = Storage.prototype;
            if (proto.removeItem.__tcSync) return;
            var orig = proto.removeItem;
            proto.removeItem = function (k) {
                var r = orig.apply(this, arguments);
                if (this === window.localStorage && k === KEY) {
                    setClearedAt(Date.now());
                    publishSoon();
                }
                return r;
            };
            proto.removeItem.__tcSync = true;
        } catch (e) { /* 無視 */ }
    })();

    /* ---------- 受信の登録 ＆ 開いた時・戻った時に自分の分を送る ---------- */
    var subscribed = false;
    function setup() {
        var c = ch();
        if (!c || typeof c.subscribe !== 'function') { setTimeout(setup, 500); return; }
        if (!subscribed) {
            subscribed = true;
            try { c.subscribe(EVENT, onReceive); } catch (e) { console.warn('[timecard-sync] 受信の登録に失敗しました:', e); }
        }
        // 接続の準備ができるまで少し待ってから、最初の送信
        setTimeout(publishNow, 2500);
    }
    setup();

    window.addEventListener('online', function () { setTimeout(publishNow, 1500); });
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') setTimeout(publishNow, 800);
    });
    window.haruTimecardSyncNow = publishNow;
})();
