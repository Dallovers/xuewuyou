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
            'atelier-lab-recent-chip',
            '',
            href
          );
          chip.setAttribute('data-exploration-recent-id', rec.id);
          container.appendChild(chip);
        });
      })
      .catch(function () {
        container.innerHTML = '<span style="color:#64748b;font-size:12px;">点击上方入口即可进入自主探究实验室。</span>';
      });
  }

  function ensureCardStyle() {
    if (document.getElementById('xwy-exploration-entry-style')) return;
    var style = document.createElement('style');
    style.id = 'xwy-exploration-entry-style';
    style.textContent = [
      '#explorationHomeCard.atelier-lab-card{margin:0 0 24px;padding:20px 24px;border:1px solid #dce1d6;border-radius:14px;background:#fffefa;box-shadow:0 1px 3px rgba(32,56,47,.05);}',
      '.atelier-lab-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px;}',
      '.atelier-lab-eyebrow{display:block;margin-bottom:4px;font-size:12px;font-weight:500;color:#586b61;letter-spacing:.04em;}',
      '.atelier-lab-title{margin:0;font-family:"CampusSerif","Noto Serif SC","Songti SC",serif;font-size:20px;line-height:28px;font-weight:700;color:#20382f;}',
      '.atelier-lab-sub{margin:4px 0 0;font-size:13px;line-height:20px;color:#586b61;}',
      '.atelier-lab-cta{display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:8px 16px;border-radius:9px;background:#234333;color:#fffefa;font-size:14px;font-weight:600;text-decoration:none;transition:background-color .2s;}',
      '.atelier-lab-cta:hover{background:#1a3528;}',
      '.atelier-lab-pills{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px;}',
      '.atelier-lab-pill{display:inline-flex;align-items:center;padding:6px 12px;border-radius:8px;border:1px solid #dce1d6;background:#f4f5ef;color:#20382f;font-size:13px;font-weight:500;text-decoration:none;transition:background-color .2s,border-color .2s,color .2s;}',
      '.atelier-lab-pill:hover{border-color:#234333;background:#234333;color:#fffefa;}',
      '.atelier-lab-recent{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding-top:12px;border-top:1px solid #ecefe7;}',
      '.atelier-lab-recent-chip{display:inline-flex;align-items:center;padding:6px 12px;border-radius:8px;border:1px solid #dce1d6;background:#f7f8f2;color:#20382f;font-size:12px;text-decoration:none;transition:border-color .2s,background-color .2s;}',
      '.atelier-lab-recent-chip:hover{border-color:#234333;background:#fffefa;}'
    ].join('');
    document.head.appendChild(style);
  }

  function injectMainSiteCard() {
    if (document.getElementById('explorationHomeCard')) return;
    ensureCardStyle();
    var anchor = document.getElementById('campusHomeShortcuts') || document.getElementById('featureDirectory');
    if (!anchor || !anchor.parentNode) return;

    var card = document.createElement('section');
    card.id = 'explorationHomeCard';
    card.className = 'atelier-lab-card';
    card.setAttribute('aria-label', '自主探究实验室');

    var head = document.createElement('div');
    head.className = 'atelier-lab-head';
    var titleWrap = document.createElement('div');
    titleWrap.innerHTML = '<span class="atelier-lab-eyebrow">3D 仿真工坊 · 自主探究</span><h2 class="atelier-lab-title">自主探究实验室</h2><p class="atelier-lab-sub">5 类数理物理交互仿真 · 真实材质建模 · 双轮对照 AI 解释 · 双人实时协作</p>';
    var enterBtn = makeLink('进入实验室 →', 'atelier-lab-cta', 'explorationCardEnter', target);
    head.appendChild(titleWrap);
    head.appendChild(enterBtn);
    card.appendChild(head);

    var quickRow = document.createElement('div');
    quickRow.className = 'atelier-lab-pills';
    Object.keys(MODEL_LABELS).forEach(function (mid) {
      var btn = makeLink(MODEL_LABELS[mid], 'atelier-lab-pill', '', workspace + '?from=main&model=' + encodeURIComponent(mid));
      quickRow.appendChild(btn);
    });
    card.appendChild(quickRow);

    var recentWrap = document.createElement('div');
    recentWrap.id = 'explorationRecentList';
    recentWrap.className = 'atelier-lab-recent';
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
      link.style.cssText = 'display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:8px;background:#bad8c2;border:1px solid #bad8c2;color:#143b28;text-decoration:none;font-weight:650;';
      nav.insertBefore(link, nav.lastElementChild || null);
    }
    if (!document.getElementById('exploration-campus-entry')) {
      var fallback = makeLink('进入自主探究实验室', '', 'exploration-campus-entry');
      fallback.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:90;padding:10px 16px;border-radius:10px;background:#234333;border:1px solid #dce1d6;color:#fffefa;font:600 14px system-ui,sans-serif;text-decoration:none;';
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
