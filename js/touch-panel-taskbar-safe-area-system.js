// ==========================================
// touch-panel-taskbar-safe-area-system.js
// ------------------------------------------
// 【直す不具合】タッチパネル（客用）の画面で、Windowsのタスクバーが下に重なって出てしまい、
//   画面の左下の「卓番〇〇」「ロック」ボタンや、ポップアップの「カートに追加」ボタンが隠れる。
//
// 【考え方】全画面のアプリの上に、Windowsのタスクバーが重なって出ることがある（通知・点滅・クリック時など）。
//   タスクバーの高さは、「画面の高さ（screen.height）」と「使える高さ（screen.availHeight）」の差で分かる。
//   その分だけ、タッチパネルの画面の下側をあけて、大事なボタンが隠れないようにする。
//   ・タスクバーを「自動的に隠す」設定にしている端末では、差が0なので、何も変わらない。
//   ・スマホ・タブレットなど、タスクバーが無い端末も、差が0なので、何も変わらない。
//
// 対象：#touch-panel-overlay（タッチパネル）、#seat-guide-overlay（お席案内）
// 見た目の指定は style.css（--tp-taskbar-h を使う）。
// index_min.html の一番最後で読み込むこと。
// ==========================================
(function touchPanelTaskbarSafeArea() {
    'use strict';
    if (window.__tpTaskbarSafeAreaLoaded) return;
    window.__tpTaskbarSafeAreaLoaded = true;

    var last = -1;

    function compute() {
        var h = 0;
        try {
            h = Math.round((window.screen.height || 0) - (window.screen.availHeight || 0));
            // 回転や拡大で、画面の高さと使える高さの向きが入れ替わる環境の保険
            if (h < 0) h = 0;
            // 大きすぎる値（上のバーなど別の理由）は無視する（タスクバーは、ふつう30〜120px）
            if (h > 160) h = 0;
        } catch (e) { h = 0; }
        return h;
    }

    function apply() {
        var h = compute();
        if (h === last) return;
        last = h;
        document.documentElement.style.setProperty('--tp-taskbar-h', h + 'px');
    }

    apply();
    window.addEventListener('resize', apply);
    window.addEventListener('orientationchange', function () { setTimeout(apply, 300); });
    document.addEventListener('fullscreenchange', apply);
    document.addEventListener('webkitfullscreenchange', apply);
    setInterval(apply, 2000);   // タスクバーの「自動的に隠す」を切り替えた時などの保険
})();
