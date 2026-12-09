// ==========================================
// ai-analysis-truncation-fix-system.js
// ------------------------------------------
// 【直す不具合】AI分析（ai-store-analysis-system.js）の回答が、たまに途中で切れる
//   （例：「曜日の傾向について、直近30日間は金」で終わってしまう）。
//
// 【原因（予想）】回答を作るAI側（GASの先）の「1回に書ける長さの上限」に達して、
//   書きかけのまま返ってきている。上限は GAS 側の設定のため、このファイルからは変えられない。
//
// 【直し方】回答の最後が「文として終わっていない」場合に、AIへ
//   「途切れた箇所の続きだけを書いてください」と自動でもう一度頼み、つなげて表示する
//   （最大2回まで）。回答が正常に終わっている時は、これまで通り1回だけで何も変わらない。
//
// ai-store-analysis-system.js は編集せず、後から読み込んで callAiForStoreAnalysis を
// 包むフック方式。index_min.html の ai-store-analysis-system.js より後で読み込むこと。
// ==========================================
(function aiAnalysisTruncationFix() {
    'use strict';
    if (window.__aiTruncFixLoaded) return;
    window.__aiTruncFixLoaded = true;

    var MAX_CONTINUES = 2;

    // 文として終わっているか（終わっていなければ途中で切れたとみなす）
    function looksTruncated(text) {
        var t = String(text || '').replace(/\s+$/, '');
        if (!t) return false;
        if (t.charAt(0) === '※') return false;                       // 「ここで停止しました」などの案内
        if (t.indexOf('レジに関係があることのみ') !== -1) return false; // 範囲外の質問への定型文
        return !/(。|！|？|!|\?|」|』|）|\)|】|です|ます|ました|でした|ません|ください|ですね|でしょう)$/.test(t);
    }

    async function requestContinuation(promptText, periods, textSoFar) {
        var summary = buildStoreAnalysisSummary(periods);
        var userText = '【店舗データ】\n' + JSON.stringify(summary) + '\n\n【質問】\n' + promptText +
            '\n\n【ここまでの回答（途中で途切れています）】\n' + textSoFar +
            '\n\n【指示】上の回答は途中で途切れています。途切れた箇所の「続きだけ」を、' +
            '途切れた文字の直後から自然につながるように書き、最後まで書き切ってください。' +
            '前置き・繰り返し・挨拶は書かないでください。すでに最後まで書けていて続きが無い場合は、「完了」とだけ書いてください。';
        var systemText = AI_SYSTEM_INSTRUCTION + '\n・今回は回答の続きを書く依頼です。指示どおり、続きの部分だけを出力してください。';

        currentAiAbortController = new AbortController();
        try {
            var response = await fetch(GAS_WEB_APP_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                signal: currentAiAbortController.signal,
                body: JSON.stringify({ token: APP_SECRET_TOKEN, systemText: systemText, userText: userText })
            });
            if (!response.ok) return '';
            var raw = await response.text();
            var data;
            try { data = JSON.parse(raw); } catch (e) { return ''; }
            if (!data || data.error || !data.reply) return '';
            return String(data.reply);
        } catch (e) {
            return '';
        } finally {
            currentAiAbortController = null;
        }
    }

    function hook() {
        if (typeof window.callAiForStoreAnalysis !== 'function' ||
            typeof buildStoreAnalysisSummary !== 'function') {
            setTimeout(hook, 300);
            return;
        }
        if (window.callAiForStoreAnalysis.__truncFix) return;
        var original = window.callAiForStoreAnalysis;

        var wrapped = async function (promptText, periods) {
            var text = await original.apply(this, arguments);
            try {
                for (var i = 0; i < MAX_CONTINUES; i++) {
                    if (aiAnalysisStopRequested) break;
                    if (!looksTruncated(text)) break;
                    var more = await requestContinuation(promptText, periods, text);
                    var m = more.replace(/^\s+/, '');
                    if (!m || /^完了[。.]?$/.test(m.trim())) break;
                    text = text + more;
                }
            } catch (e) {
                console.warn('[ai-trunc-fix] 続きの取得に失敗しました:', e);
            }
            return text;
        };
        wrapped.__truncFix = true;
        window.callAiForStoreAnalysis = wrapped;
    }
    hook();
})();
