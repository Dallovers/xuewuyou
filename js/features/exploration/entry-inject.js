/* 学无忧 · 自主探究实验室入口与主站最近记录卡片注入脚本（主站 + 公共校园）
 * 用法：在主站 index.html 与 js/features/campus-hub/index.html 各加一行：
 *   <script src="js/features/exploration/entry-inject.js" defer></script>
 * 兼容 /xuewuyou/ 子路径，重复引入不产生重复节点，网络失败不阻塞主站渲染。
 */
(function () {
  'use strict';
  if (window.__XWY_EXPLORATION_ENTRY_READY) return;
  window.__XWY_EXPLORATION_ENTRY_READY = true;

  var script = document.currentScript;
  var root = script && script.src ? new URL('../../../', script.src).href : new URL('./', location.href).href;
  var workspace = new URL('js/features/exploration/index.html', root).href;

  var path = location.pathname;
  var onCampus = path.indexOf('/js/features/campus-hub/') >= 0 || !!document.getElementById('world');
  var onMainSite = !onCampus && (path === '/' || /\/index\.html$/.test(path) || !!document.getElementById('subnavCourse'));
  var from = onCampus ? 'campus' : 'main';
  var target = workspace + '?from=' + from;

  var MODEL_LABELS = {
    pendulum: '单摆探究',
    matrix2d: '矩阵变换',
    'spring-cart': '弹簧振子',
    'surface-integral': '二重积分',
    sorting: '排序算法'
  };

  function openUrl(url, event) {
    if (event) event.preventDefault();
    try {
      if (window.top && window.top !== window.self) window.top.location.href = url;
      else location.href = url;
    } catch (error) {
      location.href = url;
    }
  }

  function makeLink(text, className, id, href) {
    var link = document.createElement('a');
    link.href = href || target;
    link.textContent = text;
    if (className) link.className = className;
    if (id) link.id = id;
    link.addEventListener('click', function (ev) { openUrl(link.href, ev); });
    return link;
  }

  function resolveApiOrigin() {
    var cfg = window.WG_DEPLOY && window.WG_DEPLOY.apiBase;
    if (cfg) {
      try { return new URL(cfg).origin; } catch (e) { /* fallback */ }
    }
    return location.origin;
  }

  function getAuthToken() {
    try {
      if (window.WG_API && typeof window.WG_API.getToken === 'function') return window.WG_API.getToken() || '';
    } catch (e) { /* ignore */ }
    try { return localStorage.getItem('xwy_token') || ''; } catch (e) { return ''; }
  }

  function refreshRecentRecords(container) {
    if (!container) return;
    var token = getAuthToken();
    if (!token) {
      container.innerHTML = '<span style="color:#64748b;font-size:12px;">登录云端账号后可在此一键继续最近的探究实验与快照。</span>';
      return;
    }
    var url = resolveApiOrigin() + '/api/exploration/scenes';
    fetch(url, { headers: { Authorization: 'Bearer ' + token } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !data.ok || !Array.isArray(data.scenes) || !data.scenes.length) {
          container.innerHTML = '<span style="color:#64748b;font-size:12px;">暂无云端探究记录，点击上方任意实验开始并保存即可同步显示。</span>';
          return;
        }
        container.innerHTML = '';
        data.scenes.slice(0, 4).forEach(function (rec) {
          var href = workspace + '?from=main&record=' + encodeURIComponent(rec.id);
          var badge = MODEL_LABELS[rec.modelId] || rec.modelId;
          var chip = makeLink(
            (rec.title || '未命名实验') + ' · ' + badge + ' · 修订 ' + (rec.revision || 1),
            '',
            '',
            href
          );
          chip.style.cssText = 'display:inline-flex;align-items:center;padding:6px 11px;border-radius:10px;border:1px solid #dbe4f0;background:#f8fafc;color:#0f172a;font-size:12px;text-decoration:none;transition:border-color .15s;';
          chip.setAttribute('data-exploration-recent-id', rec.id);
          container.appendChild(chip);
        });
      })
      .catch(function () {
        container.innerHTML = '<span style="color:#64748b;font-size:12px;">点击上方入口即可进入自主探究实验室。</span>';
      });
  }

  function injectMainSiteCard() {
    if (document.getElementById('explorationHomeCard')) return;
    var anchor = document.getElementById('campusHomeShortcuts') || document.getElementById('featureDirectory');
    if (!anchor || !anchor.parentNode) return;

    var card = document.createElement('section');
    card.id = 'explorationHomeCard';
    card.setAttribute('aria-label', '自主探究实验室');
    card.style.cssText = 'margin:16px 0;padding:16px 18px;border-radius:16px;border:1px solid rgba(148,163,184,0.28);background:linear-gradient(135deg,#ffffff 0%,#f8fbff 60%,#fff5f8 100%);box-shadow:0 6px 20px rgba(15,23,42,0.04);';

    var head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px;';
    var titleWrap = document.createElement('div');
    titleWrap.innerHTML = '<strong style="font-size:15px;color:#0f172a;">自主探究实验室</strong> <span style="font-size:12px;color:#64748b;margin-left:6px;">3D PBR 物理与数理仿真 · AI 规划解释 · 双人协作</span>';
    var enterBtn = makeLink('进入实验室 →', '', 'explorationCardEnter', target);
    enterBtn.style.cssText = 'padding:6px 12px;border-radius:9px;background:#e5457a;color:#fff;font-size:12px;font-weight:600;text-decoration:none;';
    head.appendChild(titleWrap);
    head.appendChild(enterBtn);
    card.appendChild(head);

    var quickRow = document.createElement('div');
    quickRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px;';
    Object.keys(MODEL_LABELS).forEach(function (mid) {
      var btn = makeLink(MODEL_LABELS[mid], '', '', workspace + '?from=main&model=' + encodeURIComponent(mid));
      btn.style.cssText = 'padding:5px 11px;border-radius:999px;border:1px solid #cbd5e1;background:#fff;color:#334155;font-size:12px;text-decoration:none;';
      quickRow.appendChild(btn);
    });
    card.appendChild(quickRow);

    var recentWrap = document.createElement('div');
    recentWrap.id = 'explorationRecentList';
    recentWrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding-top:8px;border-top:1px dashed #e2e8f0;';
    card.appendChild(recentWrap);

    if (anchor.id === 'campusHomeShortcuts') {
      anchor.parentNode.insertBefore(card, anchor.nextSibling);
    } else {
      anchor.parentNode.insertBefore(card, anchor);
    }

    refreshRecentRecords(recentWrap);
    if (window.WG_API && typeof window.WG_API.onAuthChange === 'function') {
      window.WG_API.onAuthChange(function () { refreshRecentRecords(recentWrap); });
    }
  }

  function injectMainSite() {
    var subnav = document.getElementById('subnavCourse');
    if (subnav && !subnav.querySelector('[data-exploration-entry]')) {
      var link = makeLink('自主探究', '', '');
      link.setAttribute('data-exploration-entry', '1');
      subnav.appendChild(link);
    }
    var directory = document.querySelector('.feature-directory-grid section:first-child');
    if (directory && !directory.querySelector('[data-exploration-entry]')) {
      var button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('data-exploration-entry', '1');
      button.textContent = '自主探究实验室';
      button.addEventListener('click', function (ev) { openUrl(target, ev); });
      directory.appendChild(button);
    }
    injectMainSiteCard();
  }

  function injectCampus() {
    var nav = document.querySelector('.campus-toolbar nav.views');
    if (nav && !document.getElementById('exploration-campus-entry')) {
      var link = makeLink('自主探究', 'exploration-entry', 'exploration-campus-entry');
      link.setAttribute('aria-label', '进入自主探究实验室');
      link.style.cssText = 'display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:9px;background:#e5457a;color:#fff;text-decoration:none;font-weight:600;';
      nav.insertBefore(link, nav.lastElementChild || null);
    }
    if (!document.getElementById('exploration-campus-entry')) {
      var fallback = makeLink('进入自主探究实验室', '', 'exploration-campus-entry');
      fallback.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:9999;padding:10px 16px;border-radius:12px;background:#e5457a;color:#fff;font:600 14px system-ui,sans-serif;text-decoration:none;box-shadow:0 8px 24px rgba(229,69,122,.32);';
      document.body.appendChild(fallback);
    }
  }

  function start() {
    if (onCampus) injectCampus();
    else if (onMainSite) injectMainSite();
    window.__XWY_EXPLORATION_ENTRY_TARGET__ = target;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
