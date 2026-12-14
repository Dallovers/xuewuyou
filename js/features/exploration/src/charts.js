/*
 * 曲线与结果区（支持全部 5 类模型）：
 * - pendulum：角度曲线（本轮实线 / 上一轮虚线）+ 周期与能量表
 * - spring-cart：位移 x(t) 曲线 + 周期/阻尼比/能量表
 * - matrix2d：行列式、秩、可逆性与向量结果表
 * - surface-integral：黎曼和与精确积分对比柱图 + 误差表
 * - sorting：实时数组柱状步骤图 + 比较/交换统计与当前步骤说明
 */
import { radToDeg } from './contract.js';

const LINE_COLORS = ['#2f6fed', '#e5457a', '#1f9c94', '#f59e0b'];

export function createCharts({ canvas, resultBox } = {}) {
  const context = canvas ? canvas.getContext('2d') : null;
  let current = { samples: [], config: null };
  let previous = null;
  let latestSample = null;
  let modelId = 'pendulum';

  function resize() {
    if (!canvas) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    if (context) context.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  function setModel(id) {
    modelId = id;
    current = { samples: [], config: null };
    previous = null;
    latestSample = null;
    if (resultBox) resultBox.innerHTML = '<p class="empty-hint">运行后显示结果</p>';
  }

  function setCurrent(samples, config) { current = { samples, config }; draw(); }
  function setPrevious(run) {
    previous = (run && (!run.config || !run.config.modelId || run.config.modelId === modelId)) ? run : null;
    draw();
  }

  function formatScalar(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    if (value === 0) return '0';
    const abs = Math.abs(value);
    if (abs < 1e-3 || abs >= 1e5) return Number(value.toPrecision(4)).toString();
    return value.toFixed(3);
  }

  function computeMatrixFallback(matrix) {
    if (!Array.isArray(matrix) || matrix.length !== 2) return null;
    const [[a, b], [c, d]] = matrix;
    const det = a * d - b * c;
    const maxAbs = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
    if (maxAbs === 0) return { determinant: 0, areaScale: 0, rank: 0, isSingular: true, isNearlySingular: false };
    const normDet = (a / maxAbs) * (d / maxAbs) - (b / maxAbs) * (c / maxAbs);
    const isSingular = Math.abs(normDet) <= 1e-12;
    const isNearlySingular = !isSingular && Math.abs(normDet) < 1e-9;
    return { determinant: det, areaScale: Math.abs(det), rank: isSingular ? 1 : 2, isSingular, isNearlySingular };
  }

  function draw() {
    if (!context) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);

    if (modelId === 'matrix2d') {
      context.fillStyle = '#64748b';
      context.font = '13px system-ui, sans-serif';
      context.fillText('二维矩阵变换结果与秩/可逆性展示在右侧结果区', 18, 32);
      return;
    }

    if (modelId === 'surface-integral') {
      const obj = latestSample && latestSample.objects && latestSample.objects[0];
      if (!obj) {
        context.fillStyle = '#64748b';
        context.font = '13px system-ui, sans-serif';
        context.fillText('运行后显示中点黎曼和与参考积分对照', 18, 32);
        return;
      }
      const vals = [
        { label: `中点黎曼和 (${obj.gridN}×${obj.gridN})`, v: obj.riemannSum, color: '#0ea5e9' },
        { label: '精确/参考积分值', v: obj.referenceIntegral, color: '#e5457a' }
      ];
      const maxAbs = Math.max(1, ...vals.map(x => Math.abs(x.v || 0)));
      const midX = width * 0.5;
      context.strokeStyle = '#cbd5e1';
      context.beginPath();
      context.moveTo(midX, 24);
      context.lineTo(midX, height - 24);
      context.stroke();
      vals.forEach((row, i) => {
        const y = 44 + i * 56;
        const w = ((row.v || 0) / maxAbs) * (width * 0.36);
        context.fillStyle = row.color;
        context.fillRect(w >= 0 ? midX : midX + w, y, Math.abs(w), 24);
        context.fillStyle = '#1e293b';
        context.font = '12px system-ui, sans-serif';
        context.fillText(`${row.label}: ${formatScalar(row.v)}`, 14, y - 6);
      });
      return;
    }

    if (modelId === 'sorting') {
      const obj = latestSample && latestSample.objects && latestSample.objects[0];
      if (!obj || !Array.isArray(obj.array)) {
        context.fillStyle = '#64748b';
        context.font = '13px system-ui, sans-serif';
        context.fillText('点击开始观察排序逐步比较与交换', 18, 32);
        return;
      }
      const arr = obj.array;
      const minV = Math.min(...arr, 0);
      const maxV = Math.max(...arr, 1);
      const span = Math.max(1, maxV - minV);
      const pad = { left: 16, right: 16, top: 24, bottom: 26 };
      const bw = Math.max(8, (width - pad.left - pad.right) / arr.length - 6);
      const comparing = new Set(obj.comparing || []);
      const swapping = new Set(obj.swapping || []);
      const sorted = new Set(obj.sortedIndices || []);
      arr.forEach((v, idx) => {
        const x = pad.left + idx * ((width - pad.left - pad.right) / arr.length) + 3;
        const h = 14 + ((v - minV) / span) * (height - pad.top - pad.bottom - 14);
        const y = height - pad.bottom - h;
        context.fillStyle = swapping.has(idx) ? '#e11d63' : comparing.has(idx) ? '#f59e0b' : idx === obj.pivotIndex ? '#8b5cf6' : sorted.has(idx) ? '#0d9488' : '#3b82f6';
        context.fillRect(x, y, bw, h);
        context.fillStyle = '#334155';
        context.font = '10px system-ui, sans-serif';
        context.fillText(String(v), x + 2, height - 10);
      });
      context.fillStyle = '#475569';
      context.font = '11px system-ui, sans-serif';
      context.fillText(`步骤 ${obj.stepIndex}/${obj.totalSteps} · 比较 ${obj.comparisons} · 交换 ${obj.swaps}`, 14, 15);
      return;
    }

    // pendulum（角度 θ°）与 spring-cart（位移 x m）共用双轮折线图引擎
    const isSpring = modelId === 'spring-cart';
    const pad = { left: 52, right: 16, top: 18, bottom: 30 };
    const plotW = Math.max(10, width - pad.left - pad.right);
    const plotH = Math.max(10, height - pad.top - pad.bottom);
    const duration = Math.max(5, (current.config && current.config.measurement.duration) || 30);
    const readVal = (item) => (isSpring ? item.x : radToDeg(item.theta));

    let maxAbs = isSpring ? 0.5 : 10;
    const scan = (list) => (list || []).forEach(s => (s.objects || []).forEach(o => {
      const v = Math.abs(readVal(o) || 0);
      if (v > maxAbs) maxAbs = v;
    }));
    scan(current.samples);
    if (previous && previous.samples) scan(previous.samples);

    const yMax = isSpring ? Math.min(2.5, Math.ceil(maxAbs * 2) / 2 + 0.25) : Math.min(65, Math.ceil(maxAbs / 5) * 5 + 5);
    const x = (time) => pad.left + (Math.min(duration, time) / duration) * plotW;
    const y = (val) => pad.top + (1 - (val + yMax) / (2 * yMax)) * plotH;

    context.strokeStyle = '#e8edf4';
    context.fillStyle = '#94a3b8';
    context.font = '11px system-ui, sans-serif';
    context.lineWidth = 1;
    [yMax, yMax / 2, 0, -yMax / 2, -yMax].forEach((value) => {
      const py = pad.top + (1 - (value + yMax) / (2 * yMax)) * plotH;
      context.beginPath();
      context.moveTo(pad.left, py);
      context.lineTo(width - pad.right, py);
      context.stroke();
      context.fillText(isSpring ? `${value.toFixed(1)}m` : `${value.toFixed(0)}°`, 6, py + 4);
    });
    context.fillText('0 s', pad.left, height - 10);
    context.fillText(`${duration} s`, width - pad.right - 26, height - 10);

    const drawSeries = (samples, config, color, dashed, alpha) => {
      if (!samples || !samples.length || !config) return;
      if (config.modelId && config.modelId !== modelId) return;
      const byId = new Map();
      samples.forEach((sample) => {
        (sample.objects || []).forEach((item) => {
          const val = readVal(item);
          if (typeof val !== 'number' || !Number.isFinite(val)) return;
          if (!byId.has(item.id)) byId.set(item.id, []);
          byId.get(item.id).push([sample.time, val]);
        });
      });
      let index = 0;
      byId.forEach((points, id) => {
        const stroke = dashed ? color : (color || LINE_COLORS[index % LINE_COLORS.length]);
        context.strokeStyle = stroke;
        context.globalAlpha = alpha;
        context.lineWidth = dashed ? 1.5 : 2;
        context.setLineDash(dashed ? [5, 4] : []);
        context.beginPath();
        points.forEach(([time, val], pointIndex) => {
          if (pointIndex === 0) context.moveTo(x(time), y(val));
          else context.lineTo(x(time), y(val));
        });
        context.stroke();
        context.setLineDash([]);
        if (!dashed) {
          const object = config.objects && config.objects.find(item => item.id === id);
          const params = object && object.params ? object.params : null;
          const label = isSpring
            ? `${id}${params && typeof params.stiffness === 'number' ? ` · k=${params.stiffness}` : ''}`
            : `${id}${params && typeof params.length === 'number' ? ` · L=${params.length.toFixed(2)}m` : ''}`;
          context.fillStyle = stroke;
          context.fillText(label, pad.left + 6 + (index % 2) * 180, pad.top + 14 + Math.floor(index / 2) * 16);
        }
        index += 1;
      });
      context.globalAlpha = 1;
    };

    drawSeries(previous && previous.samples, previous && previous.config, '#94a3b8', true, 0.85);
    drawSeries(current.samples, current.config, null, false, 1);
  }

  function summarize(sample) {
    const observations = {
      source: 'simulation',
      hasRun: Boolean(sample && typeof sample.time === 'number' && sample.time > 0),
      modelId,
      modelVersion: (sample && sample.modelVersion) || 1,
      time: sample && typeof sample.time === 'number' ? sample.time : 0,
      objects: [],
      summary: []
    };
    const sampleObjects = sample && Array.isArray(sample.objects) ? sample.objects : [];
    const configObjects = current.config && Array.isArray(current.config.objects) ? current.config.objects : [];

    if (modelId === 'pendulum') {
      const crossings = new Map();
      current.samples.forEach((item) => {
        (item.objects || []).forEach((object) => {
          if (!crossings.has(object.id)) crossings.set(object.id, []);
          crossings.get(object.id).push({ time: item.time, theta: object.theta, omega: object.omega });
        });
      });
      const ids = [];
      sampleObjects.forEach(item => { if (!ids.includes(item.id)) ids.push(item.id); });
      configObjects.forEach(item => { if (!ids.includes(item.id)) ids.push(item.id); });
      crossings.forEach((_, id) => { if (!ids.includes(id)) ids.push(id); });

      ids.forEach((id) => {
        const points = crossings.get(id) || [];
        const times = [];
        for (let i = 1; i < points.length; i += 1) {
          if (points[i - 1].theta <= 0 && points[i].theta > 0 && points[i].omega > 0) {
            const ratio = -points[i - 1].theta / (points[i].theta - points[i - 1].theta || 1);
            times.push(points[i - 1].time + ratio * (points[i].time - points[i - 1].time));
          }
        }
        const sampleObj = sampleObjects.find(item => item.id === id) || null;
        const measuredFromSeries = times.length >= 2 ? (times[times.length - 1] - times[0]) / (times.length - 1) : null;
        const measured = sampleObj && typeof sampleObj.measuredPeriod === 'number' && Number.isFinite(sampleObj.measuredPeriod) ? sampleObj.measuredPeriod : measuredFromSeries;
        const object = configObjects.find(item => item.id === id);
        const length = object ? object.params.length : 1;
        const mass = object ? object.params.mass : 1;
        const damping = object ? object.params.damping : 0;
        const theta0 = object ? object.params.theta0 : 0;
        const gravity = current.config ? current.config.environment.gravity : 9.81;
        const theory = sampleObj && typeof sampleObj.theoreticalPeriod === 'number' && Number.isFinite(sampleObj.theoreticalPeriod)
          ? sampleObj.theoreticalPeriod : 2 * Math.PI * Math.sqrt(length / gravity);
        const energy = sampleObj ? sampleObj.energy : null;
        const thetaDeg = sampleObj && typeof sampleObj.theta === 'number' ? radToDeg(sampleObj.theta) : null;
        observations.objects.push({
          id, measuredPeriod: measured, theoreticalPeriod: theory, energy, length, mass, damping, theta0, gravity, thetaDeg,
          periodSampleWindow: sampleObj ? (sampleObj.periodSampleWindow || null) : null
        });
        if (measured != null) observations.summary.push({ label: `${id} 实测周期`, value: Number(measured.toFixed(3)), unit: 's' });
        observations.summary.push({ label: `${id} 理论周期`, value: Number(theory.toFixed(3)), unit: 's' });
      });
    } else if (modelId === 'matrix2d') {
      sampleObjects.forEach((object) => {
        const fallback = computeMatrixFallback(object.matrix);
        const determinant = typeof object.determinant === 'number' ? object.determinant : (fallback ? fallback.determinant : null);
        const areaScale = typeof object.areaScale === 'number' ? object.areaScale : (fallback ? fallback.areaScale : null);
        const rank = typeof object.rank === 'number' ? object.rank : (fallback ? fallback.rank : null);
        const isSingular = typeof object.isSingular === 'boolean' ? object.isSingular : (fallback ? fallback.isSingular : null);
        const isNearlySingular = typeof object.isNearlySingular === 'boolean' ? object.isNearlySingular : (fallback ? fallback.isNearlySingular : false);
        observations.objects.push({ id: object.id, vectors: object.vectors, matrix: object.matrix, progress: object.progress, determinant, areaScale, rank, isSingular, isNearlySingular });
        if (determinant != null) observations.summary.push({ label: `${object.id} 行列式`, value: formatScalar(determinant), unit: '' });
        if (rank != null) observations.summary.push({ label: `${object.id} 秩`, value: rank, unit: '' });
        if (isSingular != null) observations.summary.push({ label: `${object.id} 可逆性`, value: isSingular ? '奇异（不可逆）' : (isNearlySingular ? '可逆（接近奇异）' : '可逆'), unit: '' });
        (object.vectors || []).forEach((vector, index) => {
          observations.summary.push({ label: `${object.id} 向量${index + 1}结果`, value: `(${formatScalar(vector.output[0])}, ${formatScalar(vector.output[1])})`, unit: '' });
        });
      });
    } else if (modelId === 'spring-cart') {
      sampleObjects.forEach((obj) => {
        observations.objects.push({ ...obj });
        if (typeof obj.measuredPeriod === 'number') observations.summary.push({ label: `${obj.id} 实测周期`, value: Number(obj.measuredPeriod.toFixed(3)), unit: 's' });
        if (typeof obj.theoreticalPeriod === 'number') observations.summary.push({ label: `${obj.id} 理论周期 T₀`, value: Number(obj.theoreticalPeriod.toFixed(3)), unit: 's' });
        if (typeof obj.energy === 'number') observations.summary.push({ label: `${obj.id} 机械能`, value: Number(obj.energy.toFixed(3)), unit: 'J' });
      });
    } else if (modelId === 'surface-integral') {
      sampleObjects.forEach((obj) => {
        const { cells, ...rest } = obj;
        observations.objects.push(rest);
        observations.summary.push({ label: `${obj.id} 中点黎曼和`, value: formatScalar(obj.riemannSum), unit: '' });
        observations.summary.push({ label: `${obj.id} 参考积分`, value: formatScalar(obj.referenceIntegral), unit: '' });
        observations.summary.push({ label: `${obj.id} 绝对误差`, value: formatScalar(obj.absError), unit: '' });
      });
    } else if (modelId === 'sorting') {
      sampleObjects.forEach((obj) => {
        observations.objects.push({ ...obj });
        observations.summary.push({ label: `${obj.id} 进度`, value: `${obj.stepIndex}/${obj.totalSteps}`, unit: '步' });
        observations.summary.push({ label: `${obj.id} 比较/交换`, value: `${obj.comparisons}/${obj.swaps}`, unit: '次' });
      });
    }
    observations.sampledAt = new Date().toISOString();
    return observations;
  }

  function renderResults(sample) {
    latestSample = sample;
    if (modelId === 'surface-integral' || modelId === 'sorting') draw();
    if (!resultBox) return;
    if (!sample || !sample.objects) {
      resultBox.innerHTML = '<p class="empty-hint">运行后显示结果</p>';
      return;
    }

    if (modelId === 'matrix2d') {
      resultBox.innerHTML = sample.objects.map((object) => {
        const fallback = computeMatrixFallback(object.matrix);
        const determinant = typeof object.determinant === 'number' ? object.determinant : (fallback ? fallback.determinant : null);
        const rank = typeof object.rank === 'number' ? object.rank : (fallback ? fallback.rank : null);
        const isSingular = typeof object.isSingular === 'boolean' ? object.isSingular : (fallback ? fallback.isSingular : null);
        const isNearlySingular = typeof object.isNearlySingular === 'boolean' ? object.isNearlySingular : (fallback ? fallback.isNearlySingular : false);
        const invertText = isSingular == null ? '—' : (isSingular ? '奇异（不可逆）' : (isNearlySingular ? '可逆（数值接近奇异）' : '可逆'));
        return `
        <div class="result-card">
          <h4>${object.id} · 变换进度 ${Math.round((object.progress || 0) * 100)}%</h4>
          <p class="mono">A = ${JSON.stringify(object.matrix)}</p>
          <p class="mono">det(A) = ${formatScalar(determinant)} · 秩 ${rank != null ? rank : '—'} · ${invertText}</p>
          <table><thead><tr><th>输入向量</th><th>结果向量 A·v</th></tr></thead><tbody>
          ${(object.vectors || []).map(vector => `<tr><td class="mono">(${vector.input.join(', ')})</td><td class="mono strong">(${vector.output.map(formatScalar).join(', ')})</td></tr>`).join('')}
          </tbody></table>
        </div>`;
      }).join('');
      return;
    }

    if (modelId === 'spring-cart') {
      resultBox.innerHTML = `<div class="result-card"><h4>弹簧振子观测 · ${sample.objects.length} 组</h4><table>
        <thead><tr><th>对象</th><th>实测周期</th><th>理论 T₀</th><th>阻尼比 ζ</th><th>位移 x</th><th>机械能</th></tr></thead><tbody>
        ${sample.objects.map(o => `<tr><td class="mono">${o.id}</td><td>${o.measuredPeriod ? o.measuredPeriod.toFixed(3) + ' s' : '采样中'}</td><td>${o.theoreticalPeriod ? o.theoreticalPeriod.toFixed(3) + ' s' : '—'}</td><td>${o.dampingRatio != null ? o.dampingRatio.toFixed(3) : '—'}</td><td>${o.x != null ? o.x.toFixed(3) + ' m' : '—'}</td><td>${o.energy != null ? o.energy.toFixed(3) + ' J' : '—'}</td></tr>`).join('')}
        </tbody></table><p class="result-note">T₀ = 2π√(m/k)，E = ½mv² + ½kx²（240 Hz RK4 求解）。</p></div>`;
      return;
    }

    if (modelId === 'surface-integral') {
      resultBox.innerHTML = sample.objects.map((o) => `
        <div class="result-card">
          <h4>${o.id} · ${o.formula || o.fnId}</h4>
          <p class="mono">区域 [${o.xMin}, ${o.xMax}] × [${o.yMin}, ${o.yMax}] · 网格 ${o.gridN}×${o.gridN}（${o.activeCells}/${o.totalCells} 柱）</p>
          <table><thead><tr><th>指标</th><th>数值</th></tr></thead><tbody>
            <tr><td>中点黎曼和 S_N</td><td class="mono strong">${formatScalar(o.riemannSum)}</td></tr>
            <tr><td>参考精确积分值</td><td class="mono">${formatScalar(o.referenceIntegral)}</td></tr>
            <tr><td>绝对误差 / 相对误差</td><td class="mono">${formatScalar(o.absError)}${o.relErrorPercent != null ? ` (${o.relErrorPercent.toFixed(3)}%)` : ''}</td></tr>
          </tbody></table>
        </div>`).join('');
      return;
    }

    if (modelId === 'sorting') {
      resultBox.innerHTML = sample.objects.map((o) => `
        <div class="result-card">
          <h4>${o.id} · ${o.algorithmLabel || o.algorithm}（${o.timeComplexity || ''}）</h4>
          <p>${o.description || ''}</p>
          <p class="mono">步骤 ${o.stepIndex}/${o.totalSteps} · 比较 <strong class="strong">${o.comparisons}</strong> 次 · 交换 <strong class="strong">${o.swaps}</strong> 次</p>
          <p class="mono">当前序列：[${(o.array || []).join(', ')}]</p>
        </div>`).join('');
      return;
    }

    const observations = summarize(sample);
    resultBox.innerHTML = `<div class="result-card"><h4>本轮观测 · ${observations.objects.length} 个对象</h4><table>
      <thead><tr><th>对象</th><th>实测周期</th><th>理论周期</th><th>当前角度</th><th>能量</th></tr></thead><tbody>
      ${observations.objects.map(item => `<tr><td class="mono">${item.id}</td><td>${item.measuredPeriod ? item.measuredPeriod.toFixed(3) + ' s' : '采样中'}</td><td>${item.theoreticalPeriod.toFixed(3)} s</td><td>${item.thetaDeg != null ? item.thetaDeg.toFixed(1) + '°' : '—'}</td><td>${item.energy != null ? item.energy.toFixed(3) + ' J' : '—'}</td></tr>`).join('')}
      </tbody></table><p class="result-note">实测周期由过零点计算，理论周期来自 T=2π√(L/g)，均取自本轮真实采样。</p></div>`;
  }

  return {
    setModel,
    setCurrent,
    setPrevious,
    summarize,
    renderResults,
    resize,
    draw,
    dispose() { current = { samples: [], config: null }; previous = null; latestSample = null; }
  };
}
