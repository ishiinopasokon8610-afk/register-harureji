/* fraud-modal-fit-system.js
 * 客用画面の詐欺注意モーダル(#customer-fraud-modal)を、画面の大きさに自動で合わせる。
 *
 * 多言語表示などで内容が縦に長くなると、箱の中身が画面からはみ出して
 * 一部（アイコン・後半の言語・ボタン）が見えなくなる。そこで、
 *   ① 画面に収まらない時だけ、箱の中の文字・行間・余白をそろえて縮めて収める
 *   ② どうしても収まらない（縮小の下限に達した）時は、箱の中でスクロール
 *      （「同意する」ボタンは style.css 側の sticky で常に見える）
 * という順で対応する。モーダルのHTML・他のjsには依存しない（.customer-fraud-box 内なら何でも対象）。
 * 画面の向き変更・リサイズ・表示切替・言語切替（中身の書き換え）のたびにやり直す。
 */
(function () {
  'use strict';

  var MODAL_ID = 'customer-fraud-modal';
  var BOX_SEL = '.customer-fraud-box';
  var MIN_SCALE = 0.45;      // これより小さくはしない（下限）
  var MIN_FONT_PX = 12;      // 文字はこのpx未満にはしない（元から小さい文字は元のまま）
  var STEPS = 10;            // 二分探索の回数
  var PROPS = ['font-size', 'line-height', 'margin-top', 'margin-bottom', 'padding-top', 'padding-bottom'];

  var touched = [];          // [{el, orig:{prop:[value, priority]}}]
  var timer = 0;

  function num(v) { var n = parseFloat(v); return isNaN(n) ? null : n; }

  function restore() {
    touched.forEach(function (t) {
      PROPS.forEach(function (p) {
        t.el.style.removeProperty(p);
        var o = t.orig[p];
        if (o && o[0]) t.el.style.setProperty(p, o[0], o[1]);
      });
    });
    touched = [];
  }

  function snapshot(box) {
    var recs = [];
    var els = box.querySelectorAll('*');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var cs = getComputedStyle(el);
      var r = {
        el: el,
        fs: num(cs.fontSize),
        lh: cs.lineHeight === 'normal' ? null : num(cs.lineHeight),
        mt: num(cs.marginTop), mb: num(cs.marginBottom),
        pt: num(cs.paddingTop), pb: num(cs.paddingBottom),
        orig: {}
      };
      PROPS.forEach(function (p) {
        r.orig[p] = [el.style.getPropertyValue(p), el.style.getPropertyPriority(p)];
      });
      recs.push(r);
    }
    return recs;
  }

  function put(el, prop, val) { el.style.setProperty(prop, val + 'px', 'important'); }

  function apply(recs, s) {
    recs.forEach(function (r) {
      if (r.fs) put(r.el, 'font-size', Math.max(r.fs * s, Math.min(r.fs, MIN_FONT_PX)));
      if (r.lh) put(r.el, 'line-height', Math.max(r.lh * s, Math.min(r.lh, MIN_FONT_PX * 1.3)));
      if (r.mt > 0) put(r.el, 'margin-top', r.mt * s);
      if (r.mb > 0) put(r.el, 'margin-bottom', r.mb * s);
      if (r.pt > 0) put(r.el, 'padding-top', r.pt * s);
      if (r.pb > 0) put(r.el, 'padding-bottom', r.pb * s);
    });
  }

  function overflows(box) { return box.scrollHeight > box.clientHeight + 1; }

  function fit() {
    var m = document.getElementById(MODAL_ID);
    if (!m) return;
    var box = m.querySelector(BOX_SEL);
    if (!box) return;

    restore();                                   // いったん元の大きさに戻して測り直す
    if (getComputedStyle(m).display === 'none') return;
    if (!overflows(box)) return;                 // もともと収まっていれば何もしない

    var recs = snapshot(box);
    touched = recs.map(function (r) { return { el: r.el, orig: r.orig }; });

    apply(recs, MIN_SCALE);
    if (overflows(box)) return;                  // 下限でも収まらない → 箱の中でスクロール

    var lo = MIN_SCALE, hi = 1;                  // lo=収まる / hi=収まらない
    for (var i = 0; i < STEPS; i++) {
      var mid = (lo + hi) / 2;
      apply(recs, mid);
      if (overflows(box)) hi = mid; else lo = mid;
    }
    apply(recs, lo);
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(fit, 30);
  }

  function init() {
    var m = document.getElementById(MODAL_ID);
    if (!m) return;

    // 表示／非表示の切替（style・class の変化）。※このスクリプトはモーダル本体の属性は触らない
    new MutationObserver(schedule).observe(m, { attributes: true, attributeFilter: ['style', 'class'] });
    // 中身の書き換え（言語切替など）。※子孫のstyle変更は監視しない（自分の変更で無限ループしないため）
    new MutationObserver(schedule).observe(m, { childList: true, subtree: true, characterData: true });

    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', function () { setTimeout(schedule, 200); });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', schedule);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule);
    schedule();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
