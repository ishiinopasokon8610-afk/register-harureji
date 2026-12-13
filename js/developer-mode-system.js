// ==========================================
// developer-mode-system.js
// ------------------------------------------
// 画面左下のバージョン表記（例: v3.0.84）を、続けて16回タップ（クリック）すると
// 「デベロッパーモード」の画面が開き、今使っている端末の
//   ・端末の種類（機種・OS）
//   ・ブラウザ（名前とバージョン）
//   ・IPアドレス（インターネットに出る時のグローバルIP）
// を表示する。あわせて
//   ・この端末の名前の設定（「レジ用スマホ」など。ブラウザは端末本来の名前を教えてくれないため、自分でつける）
//   ・いまアプリを開いている他の端末の一覧（端末の名前・種類・ブラウザ・ログイン中の担当者）
//   ・効果音のテスト（鳴らしたい音のボタンを押すと、その音が鳴る）
// も出す。他の端末の一覧は、firebase-sync-system.js の channel で「いますか？」と呼びかけ、
// 開いている端末が返事をする方式（常時の通信はしない。データ用コードが未設定だと他の端末は調べられない）。
//
// ・タップとタップの間が1.5秒以上あくと、数え直し。
// ・IPアドレスは、開いた時だけ外部サービス（api.ipify.org）に問い合わせて調べる。
//   通信できない時は「取得できませんでした」と表示する。
// ・見た目のCSSは style.css（.dev-mode-〜）に入っている。
// update-notification-system.js が作るバージョン表記を使うため、それより後ろで読み込むこと。
// ==========================================
(function developerModeSystem() {
    'use strict';
    if (window.__developerModeLoaded) return;
    window.__developerModeLoaded = true;

    var NEED_TAPS = 16;
    var MAX_GAP_MS = 1500;
    var BADGE_ID = 'app-version-badge';
    var OVERLAY_ID = 'dev-mode-overlay';

    var taps = 0;
    var lastTapAt = 0;

    /* ---------- バージョン表記をタップできるようにする ---------- */
    function prepareBadge() {
        var b = document.getElementById(BADGE_ID);
        if (!b) return;
        if (!b.classList.contains('dev-mode-hit')) b.classList.add('dev-mode-hit');
        // update-notification-system.js が付けた「pointer-events:none（触れても反応しない）」は
        // HTMLに直接書かれた指定で、CSSファイルでは上書きできないため、ここで直接解除する。
        // （解除しないと、触れた先がバージョン表記ではなく、下にあるホーム画面になってしまう）
        if (b.style.pointerEvents !== 'auto') b.style.pointerEvents = 'auto';
    }
    setInterval(prepareBadge, 1000);
    prepareBadge();

    function onBadge(e) {
        return !!(e.target && e.target.closest && e.target.closest('#' + BADGE_ID));
    }

    // 【ホーム画面の長押し（自動化バーコード一覧など）が反応しないように】
    // バージョン表記はホーム画面の上に重なっているため、連打すると、ホーム画面側の
    // 「長押し」の判定にも触れが届いて、自動バーコード一覧などが開いてしまう。
    // そこで、バージョン表記への触れは、他の処理（ホーム画面など）に渡さず、ここで止める。
    // window の「キャプチャ」段階（いちばん最初）で止めるので、他のファイルの
    // 読み込み順に関係なく先に効く。
    ['pointerdown', 'pointerup', 'pointermove', 'pointercancel', 'mousedown', 'mouseup',
     'touchstart', 'touchend', 'touchmove', 'touchcancel', 'dblclick', 'contextmenu', 'dragstart', 'selectstart'
    ].forEach(function (type) {
        window.addEventListener(type, function (e) {
            if (!onBadge(e)) return;
            e.stopImmediatePropagation();
            if (type === 'contextmenu' || type === 'dblclick' || type === 'dragstart' || type === 'selectstart') e.preventDefault();
        }, true);
    });

    window.addEventListener('click', function (e) {
        if (!onBadge(e)) return;
        e.stopImmediatePropagation();
        var now = Date.now();
        taps = (now - lastTapAt <= MAX_GAP_MS) ? taps + 1 : 1;
        lastTapAt = now;
        if (taps >= NEED_TAPS) {
            taps = 0;
            openDeveloperMode();
        }
    }, true);

    /* ---------- 端末・ブラウザの判定 ---------- */
    function detectDevice(ua, highEntropy) {
        var touch = navigator.maxTouchPoints || 0;
        var model = (highEntropy && highEntropy.model) ? highEntropy.model : '';
        var kind, os = '';

        if (/iPhone/.test(ua)) { kind = 'iPhone'; var m = ua.match(/OS (\d+)[_\d]*/); os = 'iOS' + (m ? ' ' + m[1] : ''); }
        else if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) { kind = 'iPad'; var m2 = ua.match(/OS (\d+)[_\d]*/); os = 'iPadOS' + (m2 ? ' ' + m2[1] : ''); }
        else if (/Android/.test(ua)) {
            kind = /Mobile/.test(ua) ? 'Androidスマートフォン' : 'Androidタブレット';
            var m3 = ua.match(/Android (\d+[\.\d]*)/); os = 'Android' + (m3 ? ' ' + m3[1] : '');
        }
        else if (/Windows/.test(ua)) { kind = 'Windowsパソコン'; var m4 = ua.match(/Windows NT (\d+\.\d+)/); os = 'Windows' + (m4 ? ' (NT ' + m4[1] + ')' : ''); }
        else if (/Macintosh|Mac OS X/.test(ua)) { kind = 'Mac'; os = 'macOS'; }
        else if (/CrOS/.test(ua)) { kind = 'Chromebook'; os = 'ChromeOS'; }
        else if (/Linux/.test(ua)) { kind = 'Linuxパソコン'; os = 'Linux'; }
        else { kind = '不明な端末'; }

        var text = kind;
        if (model) text += '（機種: ' + model + '）';
        if (os) text += ' / ' + os;
        text += ' / 画面 ' + screen.width + '×' + screen.height + (touch > 0 ? ' / タッチ操作あり' : '');
        return text;
    }

    function detectBrowser(ua) {
        var rules = [
            [/EdgA?\/([\d.]+)/, 'Microsoft Edge'],
            [/OPR\/([\d.]+)/, 'Opera'],
            [/SamsungBrowser\/([\d.]+)/, 'Samsung Internet'],
            [/FxiOS\/([\d.]+)/, 'Firefox（iOS）'],
            [/Firefox\/([\d.]+)/, 'Firefox'],
            [/CriOS\/([\d.]+)/, 'Chrome（iOS）'],
            [/Chrome\/([\d.]+)/, 'Chrome'],
            [/Version\/([\d.]+).*Safari/, 'Safari']
        ];
        for (var i = 0; i < rules.length; i++) {
            var m = ua.match(rules[i][0]);
            if (m) return rules[i][1] + ' ' + m[1];
        }
        return '不明なブラウザ';
    }

    function fetchWithTimeout(url, ms) {
        var ctrl = new AbortController();
        var t = setTimeout(function () { ctrl.abort(); }, ms);
        return fetch(url, { signal: ctrl.signal, cache: 'no-store' })
            .then(function (r) { clearTimeout(t); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .catch(function (e) { clearTimeout(t); throw e; });
    }

    function fetchIp() {
        return fetchWithTimeout('https://api.ipify.org?format=json', 6000)
            .catch(function () { return fetchWithTimeout('https://api64.ipify.org?format=json', 6000); })
            .then(function (d) { return d && d.ip ? String(d.ip) : null; })
            .catch(function () { return null; });
    }


    /* ---------- 端末の名前・他の端末の一覧 ---------- */
    var PRESENCE_EVENT = 'dev-presence';
    var NAME_KEY = 'pos_device_name';
    var ID_KEY = 'pos_device_id';
    var subscribedAt = 0;
    var currentPingId = '';
    var foundDevices = {};
    var onDevicesChanged = null;

    function getDeviceId() {
        var id = '';
        try { id = localStorage.getItem(ID_KEY) || ''; } catch (e) { /* 無視 */ }
        if (!id) {
            id = 'dev-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
            try { localStorage.setItem(ID_KEY, id); } catch (e) { /* 無視 */ }
        }
        return id;
    }
    function getDeviceName() {
        try { return localStorage.getItem(NAME_KEY) || ''; } catch (e) { return ''; }
    }
    function setDeviceName(v) {
        try { if (v) localStorage.setItem(NAME_KEY, v); else localStorage.removeItem(NAME_KEY); } catch (e) { /* 無視 */ }
    }
    function loginNameNow() {
        try {
            if (typeof isLoggedIn === 'function' && isLoggedIn() && typeof getCurrentSession === 'function') {
                var s = getCurrentSession();
                if (s && s.user && s.user.name) return String(s.user.name);
            }
        } catch (e) { /* 無視 */ }
        return '';
    }
    function myInfo() {
        var ua = navigator.userAgent || '';
        return {
            id: getDeviceId(),
            name: getDeviceName() || '（名前未設定）',
            kind: detectDevice(ua, null).split(' / ')[0],
            browser: detectBrowser(ua),
            login: loginNameNow()
        };
    }
    function channelOrNull() {
        return (typeof channel !== 'undefined' && channel && typeof channel.publish === 'function' && typeof channel.subscribe === 'function') ? channel : null;
    }
    function onPresence(msg) {
        var d = msg && msg.data;
        if (!d || d.from === getDeviceId() || d.id === getDeviceId()) return;
        if (d.type === 'ping') {
            // 開いた直後に再生される古い呼びかけには返事しない
            if (Date.now() - subscribedAt < 4000) return;
            if (Math.abs(Date.now() - (d.at || 0)) > 60000) return;
            var c = channelOrNull();
            if (!c) return;
            var me = myInfo();
            try { c.publish(PRESENCE_EVENT, { type: 'pong', replyTo: d.pingId, id: me.id, name: me.name, kind: me.kind, browser: me.browser, login: me.login }); } catch (e) { /* 無視 */ }
        } else if (d.type === 'pong') {
            if (d.replyTo && d.replyTo === currentPingId) {
                foundDevices[d.id] = d;
                if (onDevicesChanged) onDevicesChanged();
            }
        }
    }
    function setupPresence() {
        var c = channelOrNull();
        if (!c) { setTimeout(setupPresence, 1000); return; }
        subscribedAt = Date.now();
        try { c.subscribe(PRESENCE_EVENT, onPresence); } catch (e) { /* 無視 */ }
    }
    setupPresence();

    function sendPing() {
        foundDevices = {};
        currentPingId = 'p' + Math.random().toString(36).slice(2, 9);
        var c = channelOrNull();
        if (!c) return false;
        try { c.publish(PRESENCE_EVENT, { type: 'ping', from: getDeviceId(), pingId: currentPingId, at: Date.now() }); } catch (e) { return false; }
        return true;
    }

    function renderDevices(listEl, statusEl, canAsk, waiting) {
        listEl.textContent = '';
        var all = [Object.assign({ self: true }, myInfo())];
        Object.keys(foundDevices).forEach(function (k) { all.push(foundDevices[k]); });
        all.sort(function (a, b) { return (b.login ? 1 : 0) - (a.login ? 1 : 0); });
        all.forEach(function (d) {
            var row = document.createElement('div');
            row.className = 'dev-mode-device' + (d.login ? ' is-login' : '');
            var top = document.createElement('div');
            top.className = 'dev-mode-device-name';
            top.textContent = (d.name || '（名前未設定）') + (d.self ? '（この端末）' : '');
            var state = document.createElement('span');
            state.className = 'dev-mode-device-state';
            state.textContent = d.login ? 'ログイン中: ' + d.login : '未ログイン';
            top.appendChild(state);
            var sub = document.createElement('div');
            sub.className = 'dev-mode-device-sub';
            sub.textContent = (d.kind || '') + ' / ' + (d.browser || '');
            row.appendChild(top); row.appendChild(sub);
            listEl.appendChild(row);
        });
        statusEl.textContent = !canAsk ? '※データ用コードが未設定のため、他の端末は調べられません。'
            : (waiting ? '他の端末の返事を待っています…' : (all.length === 1 ? '他に応答した端末はありません（アプリを開いている端末だけが表示されます）。' : ''));
    }

    /* ---------- 効果音のテスト ---------- */
    function soundTests() {
        var list = [
            ['クリック', function () { playSound('click'); }, typeof playSound === 'function'],
            ['成功', function () { playSound('success'); }, typeof playSound === 'function'],
            ['エラー', function () { playSound('error'); }, typeof playSound === 'function'],
            ['ビープ', function () { playSound('beep'); }, typeof playSound === 'function'],
            ['会計完了音', function () { playCheckoutCompleteSound(); }, typeof playCheckoutCompleteSound === 'function'],
            ['アップデート通知音', function () { playUpdateNoticeSound(); }, typeof playUpdateNoticeSound === 'function'],
            ['音声（読み上げ）', function () { speak('おんせい の てすと です'); }, typeof speak === 'function']
        ];
        return list;
    }

    /* ---------- 画面 ---------- */
    function closeDeveloperMode() {
        onDevicesChanged = null;
        var o = document.getElementById(OVERLAY_ID);
        if (o) o.remove();
    }

    function addRow(table, label, value) {
        var tr = document.createElement('tr');
        var th = document.createElement('th');
        var td = document.createElement('td');
        th.textContent = label;
        td.textContent = value;
        tr.appendChild(th); tr.appendChild(td);
        table.appendChild(tr);
        return td;
    }

    function openDeveloperMode() {
        try { if (typeof playSound === 'function') playSound('success'); } catch (e) { /* 無視 */ }
        closeDeveloperMode();

        var overlay = document.createElement('div');
        overlay.id = OVERLAY_ID;
        overlay.className = 'modal-overlay dev-mode-overlay';

        var box = document.createElement('div');
        box.className = 'modal-box slide-up-modal medium dev-mode-box';

        var title = document.createElement('h3');
        title.className = 'modal-title navy';
        title.textContent = '🛠 デベロッパーモード';
        box.appendChild(title);

        var table = document.createElement('table');
        table.className = 'dev-mode-table';
        var ua = navigator.userAgent || '';

        var deviceCell = addRow(table, '端末の種類', detectDevice(ua, null));
        addRow(table, 'ブラウザ', detectBrowser(ua));
        var ipCell = addRow(table, 'IPアドレス', '調べています…');
        addRow(table, 'アプリのバージョン', (typeof APP_VERSION !== 'undefined') ? APP_VERSION : '不明');
        box.appendChild(table);

        // 機種名など、対応ブラウザだけ詳しく取れる情報があれば、あとから表示を更新する
        try {
            if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
                navigator.userAgentData.getHighEntropyValues(['model']).then(function (h) {
                    deviceCell.textContent = detectDevice(ua, h);
                }).catch(function () { /* 無視 */ });
            }
        } catch (e) { /* 無視 */ }

        fetchIp().then(function (ip) {
            ipCell.textContent = ip || '取得できませんでした（通信できない状態かもしれません）';
        });

        // ----- この端末の名前 -----
        var nameTitle = document.createElement('div');
        nameTitle.className = 'dev-mode-section-title';
        nameTitle.textContent = 'この端末の名前';
        box.appendChild(nameTitle);
        var nameRow = document.createElement('div');
        nameRow.className = 'dev-mode-name-row';
        var nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.className = 'modal-input dev-mode-name-input';
        nameInput.placeholder = '例: レジ用スマホ、事務所のパソコン';
        nameInput.maxLength = 30;
        nameInput.value = getDeviceName();
        nameInput.setAttribute('autocomplete', 'off');
        var nameSave = document.createElement('button');
        nameSave.type = 'button';
        nameSave.className = 'modal-btn primary dev-mode-small-btn';
        nameSave.textContent = '保存';
        nameRow.appendChild(nameInput); nameRow.appendChild(nameSave);
        box.appendChild(nameRow);
        var nameNote = document.createElement('div');
        nameNote.className = 'dev-mode-note';
        nameNote.textContent = '※ブラウザは、スマホ本来の名前（「〇〇のiPhone」など）を教えてくれないため、ここで自分でつけた名前を使います。';
        box.appendChild(nameNote);

        // ----- ログイン中のデバイス -----
        var devTitle = document.createElement('div');
        devTitle.className = 'dev-mode-section-title';
        devTitle.textContent = 'いま開いているデバイス';
        box.appendChild(devTitle);
        var devList = document.createElement('div');
        devList.className = 'dev-mode-devices';
        box.appendChild(devList);
        var devStatus = document.createElement('div');
        devStatus.className = 'dev-mode-note';
        box.appendChild(devStatus);
        var reBtn = document.createElement('button');
        reBtn.type = 'button';
        reBtn.className = 'modal-btn cancel dev-mode-small-btn';
        reBtn.textContent = '再検索';
        box.appendChild(reBtn);

        var canAsk = !!channelOrNull();
        var searchTimer = null;
        function search() {
            canAsk = !!channelOrNull();
            if (canAsk) canAsk = sendPing();
            renderDevices(devList, devStatus, canAsk, canAsk);
            clearTimeout(searchTimer);
            searchTimer = setTimeout(function () { renderDevices(devList, devStatus, canAsk, false); }, 5000);
        }
        onDevicesChanged = function () { renderDevices(devList, devStatus, canAsk, true); };
        nameSave.addEventListener('click', function () {
            setDeviceName(nameInput.value.trim());
            nameSave.textContent = '保存しました';
            setTimeout(function () { nameSave.textContent = '保存'; }, 1500);
            renderDevices(devList, devStatus, canAsk, false);
        });
        reBtn.addEventListener('click', search);
        search();

        // ----- 効果音のテスト -----
        var sndTitle = document.createElement('div');
        sndTitle.className = 'dev-mode-section-title';
        sndTitle.textContent = '効果音のテスト';
        box.appendChild(sndTitle);
        var sndGrid = document.createElement('div');
        sndGrid.className = 'dev-mode-sound-grid';
        soundTests().forEach(function (t) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'modal-btn cancel dev-mode-sound-btn';
            b.textContent = '▶ ' + t[0];
            if (!t[2]) { b.disabled = true; b.title = 'この画面では使えません'; }
            b.addEventListener('click', function () {
                try { t[1](); } catch (e) { console.warn('[dev-mode] 効果音のテストに失敗:', e); }
            });
            sndGrid.appendChild(b);
        });
        box.appendChild(sndGrid);
        var sndNote = document.createElement('div');
        sndNote.className = 'dev-mode-note';
        sndNote.textContent = '※音は端末の音量に従います。';
        box.appendChild(sndNote);

        var group = document.createElement('div');
        group.className = 'modal-btn-group';
        var copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'modal-btn primary';
        copyBtn.textContent = 'コピー';
        copyBtn.addEventListener('click', function () {
            var lines = Array.prototype.map.call(table.querySelectorAll('tr'), function (tr) {
                return tr.children[0].textContent + ': ' + tr.children[1].textContent;
            }).join('\n');
            var done = function () { copyBtn.textContent = 'コピーしました'; setTimeout(function () { copyBtn.textContent = 'コピー'; }, 1500); };
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(lines).then(done, function () { /* 無視 */ });
            } catch (e) { /* 無視 */ }
        });
        var closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'modal-btn cancel';
        closeBtn.textContent = '閉じる';
        closeBtn.addEventListener('click', closeDeveloperMode);
        group.appendChild(copyBtn);
        group.appendChild(closeBtn);
        box.appendChild(group);

        overlay.appendChild(box);
        // 枠の外をタップしても閉じない（連打の続きで、うっかり閉じてしまわないように）。閉じるのは「閉じる」ボタンだけ。
        document.body.appendChild(overlay);
        overlay.style.display = 'flex';
    }

    window.openDeveloperMode = openDeveloperMode;
})();
