/* ==========================================================================
   学无忧 · 交互动效与主题引擎（依据 elayadesign/ai-design-skills B7 / B11）
   - IntersectionObserver 视口入场（零 window.scroll 高频监听）
   - B11 核心标语逐词渐亮揭示（prefers-reduced-motion 自动跳过动画）
   - 外观主题下拉切换（深曜黑默认 / 素雅浅纸），避免陈词滥调日月图标
   ========================================================================== */
(function () {
  'use strict';
  if (window.__XWY_UI_MOTION_READY) return;
  window.__XWY_UI_MOTION_READY = true;

  var THEME_KEY = 'xwy_ui_theme_v2';
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function applyTheme(mode) {
    var val = mode === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', val);
    var sel = document.getElementById('uiThemeSelect');
    if (sel && sel.value !== val) sel.value = val;
    try { localStorage.setItem(THEME_KEY, val); } catch (e) { /* ignore */ }
  }

  function initTheme() {
    var saved = 'dark';
    try { saved = localStorage.getItem(THEME_KEY) || 'dark'; } catch (e) { saved = 'dark'; }
    applyTheme(saved);
    var sel = document.getElementById('uiThemeSelect');
    if (sel) {
      sel.value = saved === 'light' ? 'light' : 'dark';
      sel.addEventListener('change', function () { applyTheme(sel.value); });
    }
  }

  function initScrollReveals() {
    var targets = document.querySelectorAll('[data-reveal]');
    if (!targets.length) return;
    if (reduced || typeof IntersectionObserver === 'undefined') {
      targets.forEach(function (el) { el.classList.add('is-revealed'); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-revealed');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -24px 0px' });
    targets.forEach(function (el) { io.observe(el); });
  }

  function initTaglineReveal() {
    var host = document.getElementById('homeTaglineReveal');
    if (!host) return;
    var phrases = host.querySelectorAll('.tagline-word');
    if (!phrases.length) return;
    if (reduced || typeof IntersectionObserver === 'undefined') {
      phrases.forEach(function (w) { w.classList.add('is-lit'); });
      return;
    }
    var triggered = false;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting && !triggered) {
          triggered = true;
          phrases.forEach(function (word, idx) {
            setTimeout(function () { word.classList.add('is-lit'); }, Math.min(idx * 90, 900));
          });
          io.unobserve(host);
        }
      });
    }, { threshold: 0.2 });
    io.observe(host);
  }

  function boot() {
    initTheme();
    initScrollReveals();
    initTaglineReveal();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
