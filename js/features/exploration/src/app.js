/*
 * 学无忧 · 自主探究实验室总控（5 模型统一版）
 * 负责：工作区状态、工作室级 PBR 三维交互、参数编辑、撤销、曲线与结果、
 * 预设与教学检测、双轮 AI 规划/解释、云端保存/删除/分享、Markdown 实验报告导出与双人 Socket.IO 协作。
 */
import {
  createDefaultScene, cloneScene, MODEL_SPECS, degToRad, radToDeg,
  makeId, validateScene, MAX_HISTORY, SNAPSHOT_INTERVAL
} from './contract.js';
import { createStore, proposePosition } from './state.js';
import { createModelHost } from './model-host.js';
import {
  createServices, ApiError, UnavailableError, SessionChangedError,
  currentSessionKey, currentToken, resolveApiBase
} from './services.js';
import { createView3D } from './view3d.js';
import { createCharts } from './charts.js';

const $ = (id) => document.getElementById(id);
const el = {};
[
  'modelStatus', 'apiStatus', 'collabBadge', 'saveStatus', 'btnLesson', 'btnCollab', 'btnBack', 'btnHelp',
  'shareBanner', 'presetList', 'objectCount', 'objectList', 'btnAddObject', 'sceneTitle', 'stage3d',
  'stageHint', 'toast', 'btnRun', 'btnPause', 'btnReset', 'speed', 'clock', 'btnUndo', 'timeline',
  'timelineInfo', 'chart', 'chartTitle', 'resultBox', 'btnCompare', 'selectedId', 'paramEditor',
  'envEditor', 'aiQuickChips', 'aiInput', 'btnPlan', 'btnExplain', 'aiOutput', 'noteQuestion',
  'notePrediction', 'noteConclusion', 'btnAutoNote', 'btnSave', 'btnSaveLocal', 'btnOpen', 'btnShare',
  'btnCopy', 'btnExportReport', 'btnExport', 'importFile', 'recordList', 'saveNotice',
  'lessonModal', 'btnCloseLesson', 'lessonContent', 'collabModal', 'btnCloseCollab',
  'btnCollabCreate', 'collabCodeInput', 'btnCollabJoin', 'collabRoomInfo', 'btnCollabClaim',
  'btnCollabLeave', 'helpModal', 'btnCloseHelp'
].forEach(id => { el[id] = $(id); });

const CHART_TITLES = {
  pendulum: '角度曲线 θ(t)',
  matrix2d: '变换过程',
  'spring-cart': '位移曲线 x(t)',
  'surface-integral': '黎曼和与精确积分对照',
  sorting: '排序步骤柱状图'
};

const QUICK_PROMPTS = {
  pendulum: [
    '创建两个摆长分别为 1 米和 2 米的单摆，初始角都是 10 度',
    '把左边摆长改成 1.5 米',
    '把重力改成 3.71',
    '请解释两个单摆周期不同的原因，并引用当前参数与观测数据'
  ],
  matrix2d: [
    '创建把向量逆时针旋转 90 度的矩阵示例',
    '把矩阵改成 [[2,0],[0,0.5]]',
    '解释当前矩阵的行列式、秩和可逆性几何意义'
  ],
  'spring-cart': [
    '把 spring-1 的劲度系数改成 64',
    '把 spring-2 的阻尼系数改成 2.5',
    '解释两辆弹簧小车的周期和机械能差异'
  ],
  'surface-integral': [
    '把网格划分数改成 20',
    '解释当前中点黎曼和与精确积分值的误差来源'
  ],
  sorting: [
    '把排序算法切换成快速排序',
    '解释当前排序算法的比较与交换次数特点'
  ]
};

let modelId = 'pendulum';
let store = createStore(createDefaultScene(modelId));
let scene = store.getScene();
let selectedId = scene.objects[0].id;
let running = false;
let speed = 1;
let simTime = 0;
let lastFrame = 0;
let rafId = null;
let samples = [];
let snapshots = [];
let previousRun = null;
let currentRunConfig = cloneScene(scene);
let lastSnapshotTime = -1;
let latestSample = null;
let lastAiAnswer = '';
let currentRecordId = null;
let currentRevision = null;
let recordSource = 'cloud';
let sharedReadOnly = false;
let bootCount = 0;
let rebuildToken = 0;
let loadRequestSeq = 0;
let listRequestSeq = 0;
let dragTheta = null;
let lastChartAt = 0;
let lastResultAt = 0;
let disposed = false;

// 双人协作状态
let collabSocket = null;
let collabRoom = null; // { code, version, controllerUid, hostUid, members }
let collabSelfUid = null;
let applyingRemote = false;

const charts = createCharts({ canvas: el.chart, resultBox: el.resultBox });
const modelHost = createModelHost({
  onStatus(info) {
    el.modelStatus.textContent = `模型：${info.source === 'real' ? '真实 C 模块' : '预览模型'}`;
    el.modelStatus.className = `badge ${info.source === 'real' ? 'ok' : 'warn'}`;
    el.modelStatus.title = info.reason || '';
  }
});
const services = createServices({
  onStatus(info) {
    const mode = info.mode === 'api' ? '已连接' : info.mode === 'error' ? '接口错误' : '演示模式';
    el.apiStatus.textContent = `接口：${mode}`;
    el.apiStatus.className = `badge ${info.mode === 'api' ? 'ok' : 'warn'}`;
    el.apiStatus.title = [info.detail, info.apiBase ? `地址 ${info.apiBase}` : '', info.token ? '已读取登录 token' : '未读取到 token'].filter(Boolean).join(' · ');
  }
});
const view3d = createView3D({
  canvas: el.stage3d,
  onSelect(id) { selectObject(id); },
  onDragAngle(id, theta, start) {
    if (start) {
      running = false;
      updateRunButtons();
      dragTheta = null;
      return;
    }
    if (theta != null) {
      dragTheta = theta;
      showBobPreview(id, theta);
      el.stageHint.textContent = `拖动中：初始角 ${radToDeg(theta).toFixed(1)}°（松开后写入配置）`;
    }
  },
  onDragEnd() {
    if (dragTheta != null && selectedId) {
      store.commit([{ type: 'set-param', targetId: selectedId, name: 'theta0', value: dragTheta }], { source: 'drag' });
      toast(`初始角已更新为 ${radToDeg(dragTheta).toFixed(1)}°，请重新运行`);
    }
    dragTheta = null;
    el.stageHint.textContent = '点击选中 · 拖摆球调初始角 · 拖空白处环绕视角 · 滚轮缩放 · 双击复位';
  },
  onError(message) {
    el.stage3d.style.display = 'none';
    el.stageHint.textContent = message;
  }
});

function toast(message, duration = 2800) {
  el.toast.textContent = message;
  el.toast.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.toast.hidden = true; }, duration);
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function setSaveStatus(text) { el.saveStatus.textContent = text; }

function updateRunButtons() {
  el.btnRun.disabled = running;
  el.btnPause.disabled = !running;
  el.btnUndo.disabled = !store.canUndo();
}

function selectObject(id) {
  if (!scene.objects.some(item => item.id === id)) return;
  selectedId = id;
  view3d.setSelected(id);
  view3d.render();
  renderObjectList();
  renderParamEditor();
}

function showBobPreview(id, theta) {
  const object = scene.objects.find(item => item.id === id);
  if (!object || object.kind !== 'pendulum') return;
  const pivot = [object.position[0], object.position[1] + 3, object.position[2]];
  const position = [pivot[0] + object.params.length * Math.sin(theta), pivot[1] - object.params.length * Math.cos(theta), pivot[2]];
  const objects = latestSample && Array.isArray(latestSample.objects)
    ? latestSample.objects.map(item => item.id === id ? { ...item, theta, position, pivot } : item)
    : [{ id, theta, position, pivot }];
  view3d.updateSample({ objects });
  view3d.render();
}

/* ---------------- 运行控制 ---------------- */

async function rebuild({ notify = false, snapshot = null } = {}) {
  const token = ++rebuildToken;
  running = false;
  currentRunConfig = cloneScene(scene);
  await modelHost.rebuild(currentRunConfig);
  if (token !== rebuildToken || disposed) return;
  modelHost.reset();
  simTime = 0;
  samples = [];
  snapshots = [];
  lastSnapshotTime = -1;
  latestSample = modelHost.sample();
  charts.setCurrent(samples, currentRunConfig);
  charts.setPrevious(previousRun);
  charts.renderResults(latestSample);
  charts.draw();
  view3d.syncScene(scene);
  view3d.updateSample(latestSample);
  view3d.render();
  el.clock.textContent = `t = ${simTime.toFixed(1)} s`;
  updateTimeline();
  updateRunButtons();

  if (snapshot) {
    try {
      modelHost.restore(snapshot);
      simTime = snapshot.time || 0;
      lastSnapshotTime = simTime;
      latestSample = modelHost.sample();
      view3d.updateSample(latestSample);
      view3d.render();
      const series = snapshot.runtimeSeries || [];
      samples = series.filter(item => item.time <= simTime + 1e-6);
      snapshots = (Array.isArray(snapshot.runtimeSnapshots) && snapshot.runtimeSnapshots.length
        ? snapshot.runtimeSnapshots
        : series.map(item => ({ time: item.time, snapshot: null })))
        .filter(item => item.time <= simTime + 1e-6);
      charts.setCurrent(samples, currentRunConfig);
      charts.renderResults(latestSample);
      el.clock.textContent = `t = ${simTime.toFixed(1)} s`;
      updateTimeline();
    } catch (error) {
      toast(`快照恢复失败：${error.message}`);
    }
  }
  if (notify) toast('配置已修改，已开始新一轮实验；上一轮数据保留用于对照');
}

function recordFrame(sample) {
  latestSample = sample;
  if (simTime - lastSnapshotTime >= SNAPSHOT_INTERVAL - 1e-9) {
    const snapshot = modelHost.snapshot();
    snapshots.push({ time: simTime, snapshot });
    samples.push({ time: simTime, objects: JSON.parse(JSON.stringify(sample.objects || [])) });
    lastSnapshotTime = simTime;
    const duration = scene.measurement.duration;
    while (snapshots.length && simTime - snapshots[0].time > duration) snapshots.shift();
    while (samples.length && simTime - samples[0].time > duration) samples.shift();
  }
}

function frame(now) {
  if (disposed || !running) return;
  const elapsed = Math.min(0.06, (now - lastFrame) / 1000);
  lastFrame = now;
  let remaining = elapsed * speed;
  while (remaining > 0) {
    const step = Math.min(remaining, 1 / 120);
    modelHost.step(step);
    simTime += step;
    remaining -= step;
  }
  const sample = modelHost.sample();
  recordFrame(sample);
  view3d.updateSample(sample);
  view3d.render();

  if (now - lastChartAt > 80) {
    charts.setCurrent(samples, currentRunConfig);
    charts.setPrevious(previousRun);
    lastChartAt = now;
  }
  if (now - lastResultAt > 200) {
    charts.renderResults(sample);
    lastResultAt = now;
  }
  el.clock.textContent = `t = ${simTime.toFixed(1)} s`;
  updateTimeline();

  if (simTime >= scene.measurement.duration) {
    running = false;
    updateRunButtons();
    charts.renderResults(sample);
    toast(`本轮采样已达 ${scene.measurement.duration} 秒上限`);
    emitCollabRunState(false);
  }
  if (!disposed && running) rafId = requestAnimationFrame(frame);
}

function start(fromRemote = false) {
  if (running) return;
  if (simTime >= scene.measurement.duration) rebuild({ notify: false });
  running = true;
  lastFrame = performance.now();
  updateRunButtons();
  rafId = requestAnimationFrame(frame);
  if (!fromRemote) emitCollabRunState(true);
}

function pause(fromRemote = false) {
  running = false;
  cancelAnimationFrame(rafId);
  updateRunButtons();
  if (!fromRemote) emitCollabRunState(false);
}

function updateTimeline() {
  const max = Math.max(0, snapshots.length - 1);
  el.timeline.max = String(max);
  el.timeline.value = String(max);
  el.timelineInfo.textContent = `${max + 1} / ${snapshots.length} 帧 · ${simTime.toFixed(1)} s`;
}

/* ---------------- 界面渲染 ---------------- */

function renderQuickChips() {
  const list = QUICK_PROMPTS[modelId] || [];
  el.aiQuickChips.innerHTML = '';
  list.forEach((prompt) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip-btn';
    btn.textContent = prompt.length > 22 ? `${prompt.slice(0, 22)}…` : prompt;
    btn.title = prompt;
    btn.addEventListener('click', () => { el.aiInput.value = prompt; el.aiInput.focus(); });
    el.aiQuickChips.appendChild(btn);
  });
}

function renderPresetList() {
  const official = modelHost.getPresets();
  const list = official.length
    ? official.map((p) => ({ id: p.id, label: p.label, modelId: p.modelId, description: p.description || '', build: () => cloneScene(p.scene) }))
    : [
        { id: 'fallback-pendulum', label: '单摆 · 摆长对照（1 m / 2 m）', modelId: 'pendulum', description: '', build: () => createDefaultScene('pendulum', '比较两种摆长') },
        { id: 'fallback-matrix', label: '矩阵 · 90° 旋转', modelId: 'matrix2d', description: '', build: () => createDefaultScene('matrix2d', '矩阵旋转示例') },
        { id: 'fallback-spring', label: '弹簧 · 无阻尼与阻尼对照', modelId: 'spring-cart', description: '', build: () => createDefaultScene('spring-cart', '弹簧振子对照') },
        { id: 'fallback-surface', label: '二重积分 · 抛物面', modelId: 'surface-integral', description: '', build: () => createDefaultScene('surface-integral', '抛物面二重积分') },
        { id: 'fallback-sort', label: '排序 · 冒泡排序演示', modelId: 'sorting', description: '', build: () => createDefaultScene('sorting', '冒泡排序可视化') }
      ];

  el.presetList.innerHTML = '';
  list.forEach((preset) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'preset-item';
    button.dataset.presetModel = preset.modelId;
    if (preset.modelId === modelId) button.classList.add('is-current-model');
    button.title = preset.description || preset.label;
    button.innerHTML = `<span class="preset-label">${escapeHtml(preset.label)}</span><span class="preset-arrow" aria-hidden="true">→</span>`;
    button.addEventListener('click', () => {
      sharedReadOnly = false;
      el.shareBanner.hidden = true;
      if (modelId !== preset.modelId) switchModel(preset.modelId, false);
      const next = preset.build();
      store.replace(next, { source: 'preset' });
      currentRecordId = null;
      currentRevision = null;
      recordSource = 'cloud';
      setSaveStatus('未保存');
      const lesson = modelHost.getLesson(preset.modelId);
      if (lesson && !el.noteQuestion.value.trim()) el.noteQuestion.value = lesson.researchQuestion || '';
      toast(`已载入案例：${preset.label}`);
    });
    el.presetList.appendChild(button);
  });
}

function renderObjectList() {
  el.objectCount.textContent = `${scene.objects.length} / 4`;
  el.objectList.innerHTML = '';
  scene.objects.forEach((object) => {
    const item = document.createElement('div');
    item.className = `object-item ${object.id === selectedId ? 'selected' : ''}`;
    let meta = '';
    if (scene.modelId === 'pendulum') meta = `L=${object.params.length.toFixed(2)} m · θ₀=${radToDeg(object.params.theta0).toFixed(1)}°`;
    else if (scene.modelId === 'matrix2d') meta = `${object.params.vectors.length} 个向量`;
    else if (scene.modelId === 'spring-cart') meta = `m=${object.params.mass} kg · k=${object.params.stiffness} N/m · c=${object.params.damping}`;
    else if (scene.modelId === 'surface-integral') meta = `${object.params.fnId} · ${object.params.gridN}×${object.params.gridN}`;
    else meta = `${object.params.algorithm} · ${object.params.values.length} 个元素`;

    item.innerHTML = `<span><span class="obj-name">${escapeHtml(object.id)}</span><br><span class="obj-meta">${escapeHtml(meta)}</span></span>`;
    item.addEventListener('click', () => selectObject(object.id));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.title = `删除 ${object.id}`;
    remove.textContent = '×';
    remove.addEventListener('click', (event) => {
      event.stopPropagation();
      try {
        store.commit([{ type: 'remove-object', targetId: object.id }], { source: 'manual' });
        if (selectedId === object.id) selectedId = scene.objects[0].id;
        toast(`已删除 ${object.id}`);
      } catch (error) {
        toast(`删除失败：${error.message}`);
      }
    });
    item.appendChild(remove);
    el.objectList.appendChild(item);
  });
}

function numberInput({ label, unit, min, max, step, value, display, integer }) {
  const row = document.createElement('div');
  row.className = 'param-row';
  const shown = display === 'deg' ? radToDeg(value) : value;
  const decimals = integer || step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  const shownValue = Number(shown).toFixed(decimals);
  const unitText = display === 'deg' ? '°' : (unit || '');
  const rangeSep = min < 0 ? ' ~ ' : '–';
  const metaText = unitText ? `${unitText} · ${min}${rangeSep}${max}` : `${min}${rangeSep}${max}`;
  row.innerHTML = `
    <div class="param-head"><span>${escapeHtml(label)}</span><span class="unit">${escapeHtml(metaText)}</span></div>
    <input type="range" min="${min}" max="${max}" step="${step}" value="${shownValue}">
    <input type="number" min="${min}" max="${max}" step="${step}" value="${shownValue}">
    <div class="param-error" hidden></div>`;
  const range = row.querySelector('input[type="range"]');
  const input = row.querySelector('input[type="number"]');
  const error = row.querySelector('.param-error');
  range.addEventListener('input', () => { input.value = range.value; });
  input.addEventListener('input', () => { range.value = input.value; });
  return {
    row,
    getValue() {
      const raw = Number(input.value);
      if (!Number.isFinite(raw) || raw < min || raw > max || (integer && !Number.isInteger(raw))) {
        error.textContent = `${label} 应在 ${min}–${max} ${display === 'deg' ? '°' : unit} 之间${integer ? '（整数）' : ''}`;
        error.hidden = false;
        return null;
      }
      error.hidden = true;
      return display === 'deg' ? degToRad(raw) : raw;
    }
  };
}

function renderParamEditor() {
  const object = scene.objects.find(item => item.id === selectedId);
  if (!object) {
    el.selectedId.textContent = '未选中';
    el.paramEditor.innerHTML = '<p class="empty-hint">点击左侧组件或三维物体后编辑参数。</p>';
    return;
  }
  el.selectedId.textContent = object.id;
  el.paramEditor.innerHTML = '';
  const spec = MODEL_SPECS[modelId];

  Object.entries(spec.params).forEach(([name, def]) => {
    if (def.type === 'matrix' || def.type === 'vectors' || def.type === 'number-array') {
      const wrapper = document.createElement('div');
      wrapper.className = 'param-row';
      const label = def.type === 'matrix' ? '变换矩阵 A（2×2）' : def.type === 'vectors' ? '输入向量（1–4 个）' : def.label;
      wrapper.innerHTML = `<div class="param-head"><span>${escapeHtml(label)}</span></div><textarea class="matrix-input" spellcheck="false">${escapeHtml(JSON.stringify(object.params[name]))}</textarea><div class="param-error" hidden></div>`;
      const textarea = wrapper.querySelector('textarea');
      const error = wrapper.querySelector('.param-error');
      textarea.addEventListener('change', () => {
        let value;
        try { value = JSON.parse(textarea.value); }
        catch (parseError) {
          error.textContent = `JSON 格式错误：${parseError.message}`;
          error.hidden = false;
          return;
        }
        try {
          store.commit([{ type: 'set-param', targetId: object.id, name, value }], { source: 'manual' });
          error.hidden = true;
        } catch (commitError) {
          error.textContent = `参数未应用：${commitError.message}（字段 ${commitError.field || ''}）`;
          error.hidden = false;
        }
      });
      el.paramEditor.appendChild(wrapper);
    } else if (def.type === 'enum') {
      const wrapper = document.createElement('div');
      wrapper.className = 'param-row';
      const opts = def.options.map((opt) => {
        const val = typeof opt === 'string' ? opt : opt.value;
        const txt = typeof opt === 'string' ? opt : opt.label;
        return `<option value="${escapeHtml(val)}" ${object.params[name] === val ? 'selected' : ''}>${escapeHtml(txt)}</option>`;
      }).join('');
      wrapper.innerHTML = `<div class="param-head"><span>${escapeHtml(def.label)}</span></div><select class="param-select">${opts}</select>`;
      const sel = wrapper.querySelector('select');
      sel.addEventListener('change', () => {
        try { store.commit([{ type: 'set-param', targetId: object.id, name, value: sel.value }], { source: 'manual' }); }
        catch (error) { toast(`参数未应用：${error.message}`); }
      });
      el.paramEditor.appendChild(wrapper);
    } else {
      const displayDef = def.display === 'deg'
        ? { ...def, min: Number(radToDeg(def.min).toFixed(1)), max: Number(radToDeg(def.max).toFixed(1)), step: 0.1 }
        : def;
      const { row, getValue } = numberInput({ ...displayDef, value: object.params[name] });
      row.querySelectorAll('input').forEach(input => input.addEventListener('change', () => {
        const value = getValue();
        if (value == null) return;
        try { store.commit([{ type: 'set-param', targetId: object.id, name, value }], { source: 'manual' }); }
        catch (error) { toast(`参数未应用：${error.message}`); }
      }));
      el.paramEditor.appendChild(row);
    }
  });
}

function renderEnvEditor() {
  el.envEditor.innerHTML = '';
  if (modelId !== 'pendulum') return;
  const def = MODEL_SPECS.pendulum.environment.gravity;
  const { row, getValue } = numberInput({ ...def, value: scene.environment.gravity });
  row.querySelectorAll('input').forEach(input => input.addEventListener('change', () => {
    const value = getValue();
    if (value == null) return;
    try { store.commit([{ type: 'set-environment', name: 'gravity', value }], { source: 'manual' }); }
    catch (error) { toast(`环境参数未应用：${error.message}`); }
  }));
  el.envEditor.appendChild(row);
}

function renderAll() {
  el.sceneTitle.value = scene.title;
  renderObjectList();
  renderParamEditor();
  renderEnvEditor();
  renderQuickChips();
  updateRunButtons();
}

/* ---------------- 教学引导与随堂检测（Phase 1 & 3） ---------------- */

function openLessonModal() {
  const lesson = modelHost.getLesson(modelId);
  if (!lesson) {
    el.lessonContent.innerHTML = '<h2>教学引导</h2><p class="empty-hint">当前模型暂无教学引导（请确认已加载正式 C 模块）。</p>';
    el.lessonModal.hidden = false;
    return;
  }
  const quiz = lesson.quiz;
  el.lessonContent.innerHTML = `
    <span class="lesson-badge">${escapeHtml(lesson.subject || '自主探究')}</span>
    <h2>${escapeHtml(lesson.title)}</h2>
    <div class="lesson-block">
      <h4>研究问题与实验前预测</h4>
      <p><strong>研究问题：</strong>${escapeHtml(lesson.researchQuestion)}</p>
      <p><strong>预测引导：</strong>${escapeHtml(lesson.predictionPrompt || '')}</p>
    </div>
    <div class="lesson-block">
      <h4>探究步骤与观察要点</h4>
      <ol>${(lesson.steps || []).map(s => `<li>${escapeHtml(s)}</li>`).join('')}</ol>
      <ul>${(lesson.observationPoints || []).map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
    </div>
    <div class="lesson-block">
      <h4>公式条件与模型假设</h4>
      <ul>${(lesson.formulaConditions || []).map(f => `<li><strong>${escapeHtml(f.name)}：</strong><code>${escapeHtml(f.formula)}</code> — ${escapeHtml(f.conditions)}</li>`).join('')}</ul>
      <ul>${(lesson.assumptions || []).map(a => `<li>${escapeHtml(a)}</li>`).join('')}</ul>
    </div>
    ${quiz ? `
    <div class="lesson-block" id="quizBox">
      <h4>随堂检测（${escapeHtml(quiz.knowledgePoint || '概念核对')}）</h4>
      <p>${escapeHtml(quiz.question)}</p>
      <div class="quiz-options">
        ${quiz.options.map((opt, idx) => `
          <label class="quiz-opt">
            <input type="radio" name="explorationQuizOpt" value="${idx}">
            <span>${['A', 'B', 'C', 'D'][idx]}. ${escapeHtml(opt)}</span>
          </label>`).join('')}
      </div>
      <button type="button" id="btnSubmitLessonQuiz" class="primary">提交随堂检测</button>
      <div id="quizFeedback"></div>
    </div>` : ''}
  `;
  const submitBtn = document.getElementById('btnSubmitLessonQuiz');
  if (submitBtn && quiz) {
    submitBtn.addEventListener('click', async () => {
      const chosen = el.lessonContent.querySelector('input[name="explorationQuizOpt"]:checked');
      if (!chosen) { toast('请先选择一个选项'); return; }
      const idx = Number(chosen.value);
      const fb = document.getElementById('quizFeedback');
      submitBtn.disabled = true;
      try {
        const res = await services.submitQuiz(quiz.id, idx);
        const syncNote = res.correct
          ? (res.coinsGained > 0 ? `已计入学习记录并奖励 +${res.coinsGained} 学习币（当前余额 ${res.walletBalance}）` : '已计入学习记录（本题今日学习币已领取）')
          : '已自动记入主站错题本与 FSRS 智能复习队列';
        fb.className = `quiz-feedback ${res.correct ? 'ok' : 'err'}`;
        fb.innerHTML = `<strong>${res.correct ? '回答正确 ✓' : `回答有误（正确答案 ${escapeHtml(res.answerKey)}）`}</strong> · ${escapeHtml(syncNote)}<br>${escapeHtml(res.explanation)}`;
      } catch (error) {
        // 未登录或离线时本地判分并明确提示
        const ok = idx === quiz.answerIndex;
        fb.className = `quiz-feedback ${ok ? 'ok' : 'err'}`;
        fb.innerHTML = `<strong>${ok ? '回答正确 ✓（本机判分）' : `回答有误（正确答案 ${escapeHtml(quiz.answerKey)}，本机判分）`}</strong> · 登录后可同步错题本与学习币<br>${escapeHtml(quiz.explanation)}`;
      } finally {
        submitBtn.disabled = false;
      }
    });
  }
  el.lessonModal.hidden = false;
}

/* ---------------- 模型切换与状态同步 ---------------- */

function switchModel(next, keepName = true) {
  if (next === modelId) return;
  pause();
  modelId = next;
  document.querySelectorAll('[data-model]').forEach(button => {
    button.classList.toggle('active', button.dataset.model === next);
  });
  document.querySelectorAll('#presetList .preset-item').forEach(button => {
    button.classList.toggle('is-current-model', button.dataset.presetModel === next);
  });
  previousRun = null;
  samples = [];
  currentRecordId = null;
  currentRevision = null;
  recordSource = 'cloud';
  sharedReadOnly = false;
  el.shareBanner.hidden = true;
  hideSaveNotice();
  store.replace(createDefaultScene(next, keepName ? scene.title : MODEL_SPECS[next].label + '探究'), { source: 'model-switch' });
  selectedId = store.getScene().objects[0].id;
  charts.setModel(next);
  el.chartTitle.textContent = CHART_TITLES[next] || '结果曲线';
}

store.subscribe(({ scene: nextScene, meta }) => {
  scene = nextScene;
  if (!scene.objects.some(item => item.id === selectedId)) selectedId = scene.objects[0].id;
  const prevModelId = currentRunConfig ? currentRunConfig.modelId : modelId;
  const sameModel = prevModelId === scene.modelId;
  const preservedPrev = (meta.runtimeChange && sameModel && samples.length && meta.source !== 'model-switch' && meta.source !== 'record' && meta.source !== 'import')
    ? {
      samples: samples.slice(),
      config: cloneScene(currentRunConfig),
      observations: charts.summarize(latestSample)
    }
    : null;
  if (meta.source === 'model-switch' || meta.source === 'record' || meta.source === 'import' || meta.source === 'collab-remote' || meta.source === 'preset') {
    modelId = scene.modelId;
    document.querySelectorAll('[data-model]').forEach(button => button.classList.toggle('active', button.dataset.model === modelId));
    charts.setModel(modelId);
    el.chartTitle.textContent = CHART_TITLES[modelId] || '结果曲线';
    selectedId = scene.objects[0].id;
    if (!sameModel || meta.source === 'model-switch' || meta.source === 'record' || meta.source === 'import') {
      previousRun = null;
    }
  }
  renderAll();
  if (meta.runtimeChange) {
    if (preservedPrev) previousRun = preservedPrev;
    else if (!sameModel) previousRun = null;
    rebuild({ notify: meta.source !== 'first' && meta.source !== 'model-switch' && meta.source !== 'collab-remote' && !meta.silent });
  } else if (meta.source === 'title') {
    setSaveStatus('有未保存修改');
  }

  // 若处于双人协作房且当前持有控制权，自动同步配置给同伴
  if (!applyingRemote && meta.source !== 'first' && meta.source !== 'collab-remote' && collabRoom && collabSocket && collabRoom.controllerUid === collabSelfUid) {
    collabSocket.emit('exploration:op', { roomCode: collabRoom.code, baseVersion: collabRoom.version, scene: cloneScene(scene) }, (ack) => {
      if (ack && ack.ok) {
        collabRoom.version = ack.version;
        renderCollabState();
      } else if (ack && ack.room) {
        applyRemoteRoom(ack.room);
      }
    });
  }
});

/* ---------------- AI 规划与双轮对照解释 ---------------- */

function setBusy(button, busy, original) {
  button.disabled = busy;
  button.textContent = busy ? '处理中…' : original;
}

function aiBusy(busy) {
  setBusy(el.btnPlan, busy, '生成并应用');
  setBusy(el.btnExplain, busy, '解释结果');
}

function renderAiResult(result, kind) {
  const source = result.source === 'api' ? '真实接口' : '演示模式';
  let html = `<p class="summary">${kind} · ${source}</p>`;
  if (result.error) html += `<p style="color:#b91c4f">${escapeHtml(result.error)}</p>`;
  if (result.plan) {
    html += `<p>${escapeHtml(result.plan.summary || '')}</p>`;
    if (result.plan.operations && result.plan.operations.length) {
      html += `<ul>${result.plan.operations.map(op => `<li>${escapeHtml(JSON.stringify(op))}</li>`).join('')}</ul>`;
    }
    if (result.plan.scene) {
      html += `<p>${escapeHtml(result.plan.scene.objects.map(obj => obj.id).join('、'))} · ${escapeHtml(result.plan.scene.title)}</p>`;
    }
    if (result.plan.assumptions && result.plan.assumptions.length) {
      html += `<p class="assumption">默认与假设：${result.plan.assumptions.map(escapeHtml).join('；')}</p>`;
    }
  }
  if (result.answer) {
    lastAiAnswer = result.answer;
    html += `<p>${escapeHtml(result.answer)}</p>`;
    if (result.evidence && result.evidence.length) {
      html += `<ul class="evidence">${result.evidence.map(item => `<li>${escapeHtml(item.label)}：${escapeHtml(String(item.value))} ${escapeHtml(item.unit || '')}</li>`).join('')}</ul>`;
    }
  }
  el.aiOutput.innerHTML = html;
}

function currentNotes() {
  return { question: el.noteQuestion.value, prediction: el.notePrediction.value, conclusion: el.noteConclusion.value };
}

async function doPlan() {
  const message = el.aiInput.value.trim();
  if (!message) { toast('请先输入操作指令'); return; }
  if (/撤销|回退|上一步/.test(message)) { doUndo(); return; }
  const sessionAtStart = currentSessionKey();
  aiBusy(true);
  el.aiOutput.innerHTML = '<p class="busy">正在生成计划…</p>';
  try {
    const result = await services.plan(message, scene, { expectedSession: sessionAtStart });
    if (disposed || currentSessionKey() !== sessionAtStart) {
      el.aiOutput.innerHTML = '<p class="empty-hint">账号已切换，已丢弃旧会话的计划响应；当前场景保持不变。</p>';
      return;
    }
    if (result.plan && result.plan.kind === 'replace') {
      validateScene(result.plan.scene);
      store.replace(result.plan.scene, { source: 'ai' });
      setSaveStatus('有未保存修改');
    } else if (result.plan && result.plan.operations && result.plan.operations.length) {
      store.commit(result.plan.operations, { source: 'ai' });
      setSaveStatus('有未保存修改');
    }
    renderAiResult(result, 'AI 计划');
  } catch (error) {
    if (error instanceof SessionChangedError || currentSessionKey() !== sessionAtStart) {
      el.aiOutput.innerHTML = '<p class="empty-hint">账号已切换，已丢弃旧会话的计划响应；当前场景保持不变。</p>';
      return;
    }
    el.aiOutput.innerHTML = `<p style="color:#b91c4f">计划未应用：${escapeHtml(error.message)}（字段 ${escapeHtml(error.field || (error.detail && error.detail.field) || '配置')}）。当前场景保持不变，可手动编辑后重试。</p>`;
  } finally {
    aiBusy(false);
  }
}

async function doExplain() {
  const question = el.aiInput.value.trim() || '请解释本次实验结果';
  const sessionAtStart = currentSessionKey();
  aiBusy(true);
  el.aiOutput.innerHTML = '<p class="busy">正在整理配置与观测证据…</p>';
  try {
    const observations = charts.summarize(latestSample);
    const prevPayload = previousRun && previousRun.config
      ? { config: previousRun.config, observations: previousRun.observations || null }
      : null;
    const result = await services.explain(question, scene, observations, {
      expectedSession: sessionAtStart,
      previousRun: prevPayload
    });
    if (disposed || currentSessionKey() !== sessionAtStart) {
      el.aiOutput.innerHTML = '<p class="empty-hint">账号已切换，已丢弃旧会话的解释结果。</p>';
      return;
    }
    renderAiResult(result, prevPayload ? '双轮对照解释' : '结果解释');
  } catch (error) {
    if (error instanceof SessionChangedError || currentSessionKey() !== sessionAtStart) {
      el.aiOutput.innerHTML = '<p class="empty-hint">账号已切换，已丢弃旧会话的解释结果。</p>';
      return;
    }
    el.aiOutput.innerHTML = `<p style="color:#b91c4f">解释失败：${escapeHtml(error.message)}。手动编辑与运行仍可使用。</p>`;
  } finally {
    aiBusy(false);
  }
}

function doUndo() {
  const previous = store.undo();
  if (!previous) { toast('没有可撤销的操作'); return; }
  previousRun = null;
  setSaveStatus('有未保存修改');
  toast('已撤销上一步配置修改');
}

/* ---------------- 保存 / 删除 / 只读分享 / 报告导出 ---------------- */

function buildRecordPayload() {
  return {
    id: currentRecordId || makeId(),
    title: scene.title,
    scene: cloneScene(scene),
    runtimeSnapshot: modelHost.snapshot(),
    runtimeSeries: samples.slice(-600),
    runtimeSnapshots: snapshots.slice(-300),
    observations: charts.summarize(latestSample),
    notes: currentNotes(),
    savedAt: new Date().toISOString()
  };
}

function hideSaveNotice() {
  el.saveNotice.hidden = true;
  el.saveNotice.innerHTML = '';
}

function showSaveNotice(message, kind, actions = []) {
  el.saveNotice.hidden = false;
  el.saveNotice.className = `save-notice${kind === 'warn' ? ' warn' : ''}`;
  el.saveNotice.innerHTML = '';
  const text = document.createElement('div');
  text.textContent = message;
  el.saveNotice.appendChild(text);
  if (actions.length) {
    const row = document.createElement('div');
    row.className = 'notice-actions';
    actions.forEach(({ label, action }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', action);
      row.appendChild(button);
    });
    el.saveNotice.appendChild(row);
  }
}

function describeApiError(error) {
  if (error instanceof ApiError) {
    if (error.status === 401) return '登录状态已失效，请重新登录；当前草稿仍保留。';
    if (error.status === 403) return '当前账号无权访问这条记录；当前草稿仍保留。';
    if (error.status === 409) return '云端记录已被更新（版本冲突 409）；当前草稿仍保留。';
    return `接口返回 ${error.status}：${error.message}；当前草稿仍保留。`;
  }
  if (error instanceof UnavailableError) {
    return error.code === 'TIMEOUT'
      ? '请求超时，云端保存未完成；当前草稿仍保留。'
      : '网络不可用，云端保存未完成；当前草稿仍保留。';
  }
  return `操作失败：${error.message}；当前草稿仍保留。`;
}

async function refreshRecordRevision() {
  if (!currentRecordId || recordSource !== 'cloud') { toast('当前不是云端记录'); return; }
  const sessionAtStart = currentSessionKey();
  const targetRecordId = currentRecordId;
  try {
    const result = await services.getRecord(targetRecordId, { expectedSession: sessionAtStart });
    if (disposed || currentSessionKey() !== sessionAtStart || currentRecordId !== targetRecordId) {
      toast('账号已切换，已丢弃旧会话的版本同步结果');
      return;
    }
    if (!result.record) throw new Error('云端未找到该记录');
    currentRevision = result.record.revision;
    hideSaveNotice();
    setSaveStatus(`已同步云端修订 ${currentRevision}`);
    toast('已读取最新版本号，可重新保存');
  } catch (error) {
    if (error instanceof SessionChangedError || currentSessionKey() !== sessionAtStart) {
      toast('账号已切换，已丢弃旧会话的版本同步结果');
      return;
    }
    showSaveNotice(describeApiError(error), 'warn', [
      { label: '重试', action: refreshRecordRevision },
      { label: '保留草稿', action: hideSaveNotice }
    ]);
  }
}

function handleSaveError(error) {
  if (error instanceof ApiError && error.status === 409) {
    setSaveStatus('保存冲突');
    showSaveNotice(describeApiError(error), 'warn', [
      { label: '读取最新版本号', action: refreshRecordRevision },
      { label: '重新保存', action: doSave },
      { label: '保留草稿', action: hideSaveNotice }
    ]);
    return;
  }
  if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
    setSaveStatus(error.status === 401 ? '未登录' : '无权限');
    showSaveNotice(describeApiError(error), 'warn', [
      { label: '重新登录', action: () => { location.href = new URL('../../../index.html?login=1', document.baseURI).href; } },
      { label: '保存到本机', action: doSaveLocal },
      { label: '保留草稿', action: hideSaveNotice }
    ]);
    return;
  }
  setSaveStatus('保存失败');
  showSaveNotice(describeApiError(error), 'warn', [
    { label: '重试', action: doSave },
    { label: '保存到本机', action: doSaveLocal },
    { label: '保留草稿', action: hideSaveNotice }
  ]);
}

async function doSave() {
  if (sharedReadOnly) {
    currentRecordId = null;
    currentRevision = null;
    recordSource = 'cloud';
    sharedReadOnly = false;
    el.shareBanner.hidden = true;
  }
  const sessionAtStart = currentSessionKey();
  const payload = buildRecordPayload();
  try {
    const result = (recordSource === 'cloud' && currentRecordId && currentRevision)
      ? await services.updateRecord(currentRecordId, {
        revision: currentRevision,
        title: payload.title,
        scene: payload.scene,
        runtimeSnapshot: payload.runtimeSnapshot,
        runtimeSeries: payload.runtimeSeries,
        runtimeSnapshots: payload.runtimeSnapshots,
        observations: payload.observations,
        notes: payload.notes
      }, { expectedSession: sessionAtStart })
      : await services.saveRecord(payload, { expectedSession: sessionAtStart });
    if (disposed || currentSessionKey() !== sessionAtStart) {
      toast('账号已切换，已丢弃旧账号的保存响应；当前草稿保持不变');
      return;
    }
    currentRecordId = result.record.id || currentRecordId;
    currentRevision = result.record.revision != null ? result.record.revision : currentRevision;
    recordSource = 'cloud';
    hideSaveNotice();
    setSaveStatus(`已保存 · 云端 · 修订 ${currentRevision} · ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`);
    toast(`已保存到云端记录（${result.record.revision ? `修订 ${result.record.revision}` : '新建'}）`);
  } catch (error) {
    if (error instanceof SessionChangedError || currentSessionKey() !== sessionAtStart) {
      toast('账号已切换，已丢弃旧账号的保存响应；当前草稿保持不变');
      return;
    }
    handleSaveError(error);
  }
}

function doSaveLocal() {
  const payload = buildRecordPayload();
  if (recordSource !== 'local') payload.id = makeId();
  const result = services.saveLocalRecord(payload);
  currentRecordId = result.record.id;
  currentRevision = result.record.revision;
  recordSource = 'local';
  hideSaveNotice();
  setSaveStatus(`已保存 · 本机 · ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`);
  toast('已由你的选择保存到本机（不写入云端）');
}

async function doShare() {
  if (!currentRecordId || recordSource !== 'cloud') {
    toast('请先点击“保存记录”存至云端后再生成分享链接');
    return;
  }
  const sessionAtStart = currentSessionKey();
  try {
    const res = await services.shareRecord(currentRecordId, { expectedSession: sessionAtStart });
    const fullUrl = new URL(`?share=${encodeURIComponent(res.shareToken)}`, location.href.split('?')[0]).href;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try { await navigator.clipboard.writeText(fullUrl); } catch { /* ignore */ }
    }
    showSaveNotice(`已生成只读分享链接（他人可打开查看快照，无法修改你的原记录）：${fullUrl}`, 'info', [
      { label: '复制链接', action: async () => { try { await navigator.clipboard.writeText(fullUrl); toast('链接已复制'); } catch { toast(fullUrl); } } },
      { label: '关闭', action: hideSaveNotice }
    ]);
    toast('已生成只读分享链接');
  } catch (error) {
    if (error instanceof SessionChangedError) return;
    toast(describeApiError(error));
  }
}

async function doOpenList() {
  const seq = ++listRequestSeq;
  const listSession = currentSessionKey();
  let cloud = [];
  let notice = '';
  try {
    const result = await services.listScenes({ expectedSession: listSession });
    if (disposed || seq !== listRequestSeq || currentSessionKey() !== listSession) return;
    cloud = result.scenes;
    notice = result.notice || '';
  } catch (error) {
    if (error instanceof SessionChangedError || seq !== listRequestSeq || currentSessionKey() !== listSession) return;
    notice = describeApiError(error);
  }
  const local = services.listLocalRecords().map(item => ({ ...item, local: true }));
  const seen = new Set(cloud.map(item => item.id));
  const records = [...cloud, ...local.filter(item => !seen.has(item.id))];
  el.recordList.innerHTML = '';
  if (notice) {
    const hint = document.createElement('span');
    hint.className = 'empty-hint';
    hint.textContent = notice;
    el.recordList.appendChild(hint);
  }
  if (!records.length) {
    const empty = document.createElement('span');
    empty.className = 'empty-hint';
    empty.textContent = '暂无记录，先点击“保存记录”。';
    el.recordList.appendChild(empty);
  } else {
    records.forEach((record) => {
      const row = document.createElement('span');
      row.className = 'record-row';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'record-item';
      const source = record.local ? '本机' : '云端';
      const revision = record.revision ? ` · 修订 ${record.revision}` : '';
      button.textContent = `${record.title || record.scene?.title || '未命名'} · ${source}${revision} · ${new Date(record.savedAt || Date.now()).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}`;
      button.addEventListener('click', () => loadRecord(record, record.local ? {} : { expectedSession: listSession }));
      row.appendChild(button);
      if (!record.local) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'record-delete';
        del.title = '删除云端记录';
        del.textContent = '×';
        del.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          try {
            await services.deleteRecord(record.id, { expectedSession: listSession });
            if (currentRecordId === record.id) { currentRecordId = null; currentRevision = null; setSaveStatus('已删除'); }
            toast('已删除云端记录');
            doOpenList();
          } catch (error) {
            if (!(error instanceof SessionChangedError)) toast(describeApiError(error));
          }
        });
        row.appendChild(del);
      }
      el.recordList.appendChild(row);
    });
  }
  el.recordList.hidden = false;
}

async function applyLoadedDetail(detail, { isShared = false } = {}) {
  store.replace(detail.scene, { source: 'record' });
  sharedReadOnly = isShared;
  recordSource = isShared ? 'shared' : (detail.local ? 'local' : 'cloud');
  currentRecordId = isShared ? null : detail.id;
  currentRevision = isShared ? null : detail.revision;
  const notes = detail.notes || {};
  el.noteQuestion.value = notes.question || '';
  el.notePrediction.value = notes.prediction || '';
  el.noteConclusion.value = notes.conclusion || '';
  if (detail.runtimeSnapshot) {
    detail.runtimeSnapshot.runtimeSeries = detail.runtimeSeries || [];
    detail.runtimeSnapshot.runtimeSnapshots = detail.runtimeSnapshots || [];
    await rebuild({ notify: false, snapshot: detail.runtimeSnapshot });
  }
  if (isShared) {
    el.shareBanner.hidden = false;
    el.shareBanner.innerHTML = `<span>只读分享实验 · 来自 <strong>${escapeHtml(detail.ownerNick || '同学')}</strong>（${escapeHtml(detail.title || '')}）。可自由运行观察，点击“保存记录”将另存为你的个人副本。</span>`;
    setSaveStatus('只读分享');
  } else {
    el.shareBanner.hidden = true;
    setSaveStatus(`已打开 · ${recordSource === 'local' ? '本机' : '云端'} · 修订 ${detail.revision || 1}`);
  }
  el.recordList.hidden = true;
}

async function loadRecord(record, options = {}) {
  const requestSeq = ++loadRequestSeq;
  const sessionAtStart = options.expectedSession || currentSessionKey();
  if (!record.local && currentSessionKey() !== sessionAtStart) {
    el.recordList.hidden = true;
    toast('账号已切换，已忽略旧账号记录；请重新打开记录列表');
    return;
  }
  let detail = record;
  if (!record.scene) {
    try {
      if (record.local) detail = services.getLocalRecord(record.id);
      else detail = (await services.getRecord(record.id, { expectedSession: sessionAtStart })).record;
    } catch (error) {
      if (error instanceof SessionChangedError || currentSessionKey() !== sessionAtStart) {
        toast('账号已切换，已忽略旧账号的打开请求；当前草稿保持不变');
        return;
      }
      toast(describeApiError(error));
      return;
    }
  }
  if (disposed || requestSeq !== loadRequestSeq) return;
  if (!record.local && currentSessionKey() !== sessionAtStart) {
    toast('账号已切换，已忽略旧账号记录；当前草稿保持不变');
    return;
  }
  if (!detail) { toast('记录不存在或不属于当前账号'); return; }
  await applyLoadedDetail(detail);
  toast('记录已恢复，可继续编辑与运行');
}

function doExport() {
  const payload = {
    kind: 'xwy-exploration-record',
    version: 1,
    scene: cloneScene(scene),
    notes: currentNotes(),
    observations: charts.summarize(latestSample),
    runtimeSnapshot: modelHost.snapshot(),
    runtimeSeries: samples.slice(-600),
    runtimeSnapshots: snapshots.slice(-300),
    savedAt: new Date().toISOString()
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${scene.title.replace(/[^\w\u4e00-\u9fa5-]/g, '_') || '探究记录'}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('已导出 JSON');
}

function doExportReport() {
  const obs = charts.summarize(latestSample);
  const notes = currentNotes();
  const lesson = modelHost.getLesson(scene.modelId);
  const lines = [
    `# 自主探究实验报告：${scene.title}`,
    '',
    `- **实验模型**：${MODEL_SPECS[scene.modelId].label}（\`${scene.modelId}\`）`,
    `- **导出时间**：${new Date().toLocaleString('zh-CN')}`,
    `- **仿真时间**：${simTime.toFixed(2)} s`,
    scene.modelId === 'pendulum' ? `- **重力加速度**：${scene.environment.gravity} m/s²` : '',
    '',
    '## 一、实验配置',
    '',
    '| 组件 ID | 参数详情 |',
    '| --- | --- |',
    ...scene.objects.map((o) => `| \`${o.id}\` | \`${JSON.stringify(o.params)}\` |`),
    '',
    '## 二、观测与计算结果',
    '',
    '| 指标 | 数值 | 单位 |',
    '| --- | --- | --- |',
    ...(obs.summary.length
      ? obs.summary.map((s) => `| ${s.label} | ${s.value} | ${s.unit || ''} |`)
      : ['| 暂无采样 | — | — |']),
    '',
    '## 三、探究记录与反思',
    '',
    `- **研究问题**：${notes.question || (lesson ? lesson.researchQuestion : '（未填写）')}`,
    `- **实验预测**：${notes.prediction || '（未填写）'}`,
    `- **实验结论**：${notes.conclusion || '（未填写）'}`,
    '',
    ...(lastAiAnswer ? ['## 四、AI 辅助解释', '', lastAiAnswer, ''] : [])
  ].filter((line) => line !== undefined);

  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${scene.title.replace(/[^\w\u4e00-\u9fa5-]/g, '_') || '探究报告'}.md`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('已导出 Markdown 实验报告');
}

function doImport(file) {
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const data = JSON.parse(reader.result);
      const imported = data.scene || data;
      validateScene(imported);
      store.replace(imported, { source: 'import' });
      if (data.notes) {
        el.noteQuestion.value = data.notes.question || '';
        el.notePrediction.value = data.notes.prediction || '';
        el.noteConclusion.value = data.notes.conclusion || '';
      }
      currentRecordId = null;
      currentRevision = null;
      recordSource = 'cloud';
      setSaveStatus('导入后未保存');
      toast('JSON 已导入并通过协议校验');
    } catch (error) {
      toast(`导入失败：${error.message}（字段 ${error.field || '配置'}）`);
    }
  };
  reader.readAsText(file);
}

/* ---------------- 双人实时协作实验室（Phase 4, Socket.IO） ---------------- */

function resolveSocketOrigin() {
  const apiBase = resolveApiBase();
  try { return new URL(apiBase, location.href).origin; } catch { return location.origin; }
}

function decodeSelfUid() {
  const token = currentToken();
  if (!token) return null;
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const json = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    return json.uid || null;
  } catch {
    return null;
  }
}

function renderCollabState() {
  if (!collabRoom) {
    el.collabBadge.hidden = true;
    el.btnCollabClaim.hidden = true;
    el.btnCollabLeave.hidden = true;
    el.collabRoomInfo.innerHTML = '<p class="empty-hint">尚未加入协作房。需先登录云端账号。</p>';
    return;
  }
  const isCtrl = collabRoom.controllerUid === collabSelfUid;
  el.collabBadge.hidden = false;
  el.collabBadge.className = `badge ${isCtrl ? 'ok' : 'warn'}`;
  el.collabBadge.textContent = `协作 ${collabRoom.code} · ${isCtrl ? '控制中' : '观察中'}`;
  el.btnCollabClaim.hidden = isCtrl;
  el.btnCollabLeave.hidden = false;
  const membersHtml = (collabRoom.members || []).map((m) =>
    `<li>${escapeHtml(m.nick)}${m.isController ? ' <strong>（当前控制者）</strong>' : ''}${m.uid === collabSelfUid ? ' · 我' : ''}</li>`
  ).join('');
  el.collabRoomInfo.innerHTML = `
    <p><strong>房间码：</strong><span class="mono strong">${escapeHtml(collabRoom.code)}</span> · 版本 v${collabRoom.version}</p>
    <p><strong>在线成员（${(collabRoom.members || []).length}）：</strong></p>
    <ul>${membersHtml}</ul>
  `;
}

function applyRemoteRoom(room) {
  collabRoom = room;
  renderCollabState();
  if (room && room.scene) {
    applyingRemote = true;
    try {
      store.replace(room.scene, { source: 'collab-remote', silent: true });
      if (room.runtimeSnapshot) rebuild({ notify: false, snapshot: room.runtimeSnapshot });
    } finally {
      applyingRemote = false;
    }
  }
}

function emitCollabRunState(isRunning) {
  if (!collabSocket || !collabRoom || collabRoom.controllerUid !== collabSelfUid) return;
  collabSocket.emit('exploration:run-state', {
    roomCode: collabRoom.code,
    running: isRunning,
    time: simTime,
    runtimeSnapshot: modelHost.snapshot()
  });
}

function ensureCollabSocket() {
  return new Promise((resolve, reject) => {
    if (collabSocket && collabSocket.connected) return resolve(collabSocket);
    if (typeof window.io !== 'function') return reject(new Error('未加载 Socket.IO 客户端'));
    const token = currentToken();
    if (!token) return reject(new Error('请先登录云端账号再使用双人协作'));
    collabSelfUid = decodeSelfUid();
    const origin = resolveSocketOrigin();
    const sock = window.io(`${origin}/community`, { auth: { token }, transports: ['websocket', 'polling'] });
    sock.once('connect', () => {
      collabSocket = sock;
      resolve(sock);
    });
    sock.once('connect_error', (err) => reject(new Error(err && err.message ? err.message : '协作连接失败')));
    sock.on('exploration:members', (msg) => {
      if (!collabRoom || msg.roomCode !== collabRoom.code) return;
      collabRoom.members = msg.members;
      collabRoom.controllerUid = msg.controllerUid;
      collabRoom.hostUid = msg.hostUid;
      renderCollabState();
    });
    sock.on('exploration:control', (msg) => {
      if (!collabRoom || msg.roomCode !== collabRoom.code) return;
      collabRoom.controllerUid = msg.controllerUid;
      collabRoom.members = msg.members;
      renderCollabState();
      toast(`器材控制权已切换给 ${msg.controllerNick || '同伴'}`);
    });
    sock.on('exploration:synced', (msg) => {
      if (!collabRoom || msg.roomCode !== collabRoom.code) return;
      collabRoom.version = msg.version;
      renderCollabState();
      if (msg.actorUid === collabSelfUid) return;
      applyingRemote = true;
      try {
        store.replace(msg.scene, { source: 'collab-remote', silent: true });
        if (msg.runtimeSnapshot) rebuild({ notify: false, snapshot: msg.runtimeSnapshot });
        toast(`${msg.actorNick || '同伴'} 更新了实验配置（v${msg.version}）`);
      } finally {
        applyingRemote = false;
      }
    });
    sock.on('exploration:run-state', (msg) => {
      if (!collabRoom || msg.roomCode !== collabRoom.code || msg.actorUid === collabSelfUid) return;
      if (msg.runtimeSnapshot) {
        rebuild({ notify: false, snapshot: msg.runtimeSnapshot }).then(() => {
          if (msg.running) start(true);
          else pause(true);
        });
      } else if (msg.running) {
        start(true);
      } else {
        pause(true);
      }
    });
  });
}

async function doCollabCreate() {
  try {
    const sock = await ensureCollabSocket();
    sock.emit('exploration:create', { scene: cloneScene(scene), runtimeSnapshot: modelHost.snapshot() }, (ack) => {
      if (!ack || !ack.ok) { toast((ack && ack.error) || '创建协作房失败'); return; }
      collabRoom = ack.room;
      renderCollabState();
      toast(`已创建协作房 ${collabRoom.code}，把房间码发给同伴即可加入`);
    });
  } catch (err) {
    toast(err.message);
  }
}

async function doCollabJoin() {
  const code = el.collabCodeInput.value.trim().toUpperCase();
  if (!code) { toast('请输入 6 位协作房间码'); return; }
  try {
    const sock = await ensureCollabSocket();
    sock.emit('exploration:join', { roomCode: code }, (ack) => {
      if (!ack || !ack.ok) { toast((ack && ack.error) || '加入协作房失败'); return; }
      applyRemoteRoom(ack.room);
      toast(`已加入协作房 ${ack.room.code}`);
    });
  } catch (err) {
    toast(err.message);
  }
}

/* ---------------- 入口与生命周期 ---------------- */

function backTarget() {
  const from = new URLSearchParams(location.search).get('from');
  if (from === 'campus') return new URL('../campus-hub/index.html', document.baseURI).href;
  return new URL('../../../index.html', document.baseURI).href;
}

function bindEvents() {
  document.querySelectorAll('[data-model]').forEach(button => {
    button.addEventListener('click', () => switchModel(button.dataset.model));
  });
  el.btnRun.addEventListener('click', () => start(false));
  el.btnPause.addEventListener('click', () => pause(false));
  el.btnReset.addEventListener('click', () => { previousRun = null; rebuild({ notify: false }); emitCollabRunState(false); toast('已重置本轮实验'); });
  el.speed.addEventListener('change', () => { speed = Number(el.speed.value) || 1; });
  el.btnUndo.addEventListener('click', doUndo);
  el.timeline.addEventListener('input', () => {
    pause(true);
    const index = Number(el.timeline.value);
    const entry = snapshots[index];
    if (!entry || !entry.snapshot) return;
    try {
      modelHost.restore(entry.snapshot);
      simTime = entry.time;
      lastSnapshotTime = simTime;
      samples = samples.filter(item => item.time <= simTime + 1e-6);
      latestSample = modelHost.sample();
      view3d.updateSample(latestSample);
      view3d.render();
      charts.setCurrent(samples, currentRunConfig);
      charts.renderResults(latestSample);
      el.clock.textContent = `t = ${simTime.toFixed(1)} s`;
      emitCollabRunState(false);
    } catch (error) {
      toast(`时间轴恢复失败：${error.message}`);
    }
  });
  el.btnAddObject.addEventListener('click', () => {
    if (scene.objects.length >= 4) { toast('每个场景最多 4 个组件'); return; }
    const defaults = MODEL_SPECS[modelId].defaults;
    const id = `${modelId}-${scene.objects.length + 1}`;
    try {
      store.commit([{ type: 'add-object', object: { id, kind: modelId, position: proposePosition(scene), params: cloneScene(defaults) } }], { source: 'manual' });
      selectedId = store.getScene().objects.find(item => item.id === id) ? id : selectedId;
      toast(`已添加 ${id}`);
    } catch (error) { toast(`添加失败：${error.message}`); }
  });
  el.sceneTitle.addEventListener('change', () => {
    const title = el.sceneTitle.value.trim() || '自主探究';
    store.replace({ ...scene, title }, { source: 'title', runtimeChange: false, silent: true });
  });
  el.btnCompare.addEventListener('click', () => {
    if (!previousRun) { toast('还没有上一轮数据；修改参数后运行即可形成对照'); return; }
    charts.setPrevious(previousRun);
    toast('对照已显示：虚线为上一轮，实线为本轮；点击“解释结果”可由 AI 对比分析');
  });
  el.btnPlan.addEventListener('click', doPlan);
  el.btnExplain.addEventListener('click', doExplain);
  el.btnAutoNote.addEventListener('click', () => {
    const observations = charts.summarize(latestSample);
    const configText = scene.objects.map(obj => `${obj.id}: ${JSON.stringify(obj.params)}`).join('；');
    el.notePrediction.value = `${el.notePrediction.value}\n[引用配置 ${new Date().toLocaleTimeString('zh-CN')}] ${configText}`.trim();
    el.noteConclusion.value = `${el.noteConclusion.value}\n[引用观测] ${observations.summary.map(item => `${item.label}=${item.value}${item.unit}`).join('；') || '暂无采样'}`.trim();
    toast('已把本轮配置与观测追加到探究记录');
  });
  el.btnSave.addEventListener('click', doSave);
  el.btnSaveLocal.addEventListener('click', doSaveLocal);
  el.btnOpen.addEventListener('click', doOpenList);
  el.btnShare.addEventListener('click', doShare);
  el.btnCopy.addEventListener('click', async () => {
    currentRecordId = null;
    currentRevision = null;
    recordSource = 'cloud';
    sharedReadOnly = false;
    el.shareBanner.hidden = true;
    await doSave();
  });
  el.btnExportReport.addEventListener('click', doExportReport);
  el.btnExport.addEventListener('click', doExport);
  el.importFile.addEventListener('change', () => { if (el.importFile.files[0]) doImport(el.importFile.files[0]); });

  el.btnLesson.addEventListener('click', openLessonModal);
  el.btnCloseLesson.addEventListener('click', () => { el.lessonModal.hidden = true; });
  el.lessonModal.addEventListener('click', (event) => { if (event.target === el.lessonModal) el.lessonModal.hidden = true; });

  el.btnCollab.addEventListener('click', () => { renderCollabState(); el.collabModal.hidden = false; });
  el.btnCloseCollab.addEventListener('click', () => { el.collabModal.hidden = true; });
  el.collabModal.addEventListener('click', (event) => { if (event.target === el.collabModal) el.collabModal.hidden = true; });
  el.btnCollabCreate.addEventListener('click', doCollabCreate);
  el.btnCollabJoin.addEventListener('click', doCollabJoin);
  el.btnCollabClaim.addEventListener('click', () => {
    if (!collabSocket || !collabRoom) return;
    collabSocket.emit('exploration:claim', { roomCode: collabRoom.code }, (ack) => {
      if (!ack || !ack.ok) toast((ack && ack.error) || '接管失败');
    });
  });
  el.btnCollabLeave.addEventListener('click', () => {
    if (collabSocket && collabRoom) collabSocket.emit('exploration:leave', { roomCode: collabRoom.code });
    collabRoom = null;
    renderCollabState();
    toast('已退出协作房');
  });

  el.btnBack.addEventListener('click', () => { location.href = backTarget(); });
  el.btnHelp.addEventListener('click', () => { el.helpModal.hidden = false; });
  el.btnCloseHelp.addEventListener('click', () => { el.helpModal.hidden = true; });
  el.helpModal.addEventListener('click', (event) => { if (event.target === el.helpModal) el.helpModal.hidden = true; });

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); doUndo(); }
    if (event.key === 'Escape') {
      el.helpModal.hidden = true;
      el.lessonModal.hidden = true;
      el.collabModal.hidden = true;
      el.recordList.hidden = true;
    }
  });

  resizeObserver = new ResizeObserver(() => { view3d.resize(); charts.resize(); charts.draw(); });
  resizeObserver.observe(el.stage3d);
  resizeObserver.observe(el.chart);
  window.addEventListener('pagehide', dispose, { once: true });
}

let resizeObserver = null;

function dispose() {
  if (disposed) return;
  disposed = true;
  pause(true);
  clearTimeout(toast.timer);
  if (collabSocket) {
    if (collabRoom) collabSocket.emit('exploration:leave', { roomCode: collabRoom.code });
    collabSocket.disconnect();
    collabSocket = null;
  }
  if (resizeObserver) resizeObserver.disconnect();
  view3d.dispose();
  charts.dispose();
  modelHost.dispose();
  services.dispose();
  store.dispose();
}

async function handleInitialUrlParams() {
  const params = new URLSearchParams(location.search);
  const shareToken = params.get('share');
  const recordId = params.get('record');
  const initialModel = params.get('model');

  if (shareToken) {
    try {
      const res = await services.getSharedRecord(shareToken);
      await applyLoadedDetail(res.record, { isShared: true });
      toast('已载入只读分享实验');
      return;
    } catch (error) {
      toast(`打开分享链接失败：${error.message}`);
    }
  }
  if (recordId) {
    try {
      const res = await services.getRecord(recordId);
      if (res && res.record) {
        await applyLoadedDetail(res.record, { isShared: false });
        toast('已恢复云端探究记录');
        return;
      }
    } catch (error) {
      toast(`打开记录失败：${describeApiError(error)}`);
    }
  }
  if (initialModel && MODEL_SPECS[initialModel] && initialModel !== modelId) {
    switchModel(initialModel, false);
  }
}

async function init() {
  bootCount += 1;
  window.__XWY_BOOT_COUNT__ = bootCount;
  await modelHost.loadModule();
  renderPresetList();
  bindEvents();
  view3d.resize();
  charts.resize();
  el.chartTitle.textContent = CHART_TITLES[modelId];
  charts.setModel(modelId);
  await rebuild({ notify: false });
  store.commit([], { source: 'first' });
  await handleInitialUrlParams();
  window.__XWY_EXPLORATION_BOOTED = true;
  const errorPanel = document.querySelector('.boot-error');
  if (errorPanel) errorPanel.remove();
}

let bootstrapPromise = null;

export function bootstrap() {
  if (!bootstrapPromise) {
    bootstrapPromise = init().catch((error) => {
      window.__XWY_BOOT_ERROR__ = error;
      console.error('[exploration] init failed', error);
      try { dispose(); } catch (cleanupError) { console.error('[exploration] cleanup failed', cleanupError); }
      throw error;
    });
  }
  return bootstrapPromise;
}
