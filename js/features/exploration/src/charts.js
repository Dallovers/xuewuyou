/*
 * 曲线与结果区：单摆绘制本轮/上一轮角度曲线并标注各自配置；
 * 矩阵显示输入向量、结果向量及变换矩阵。只消费模型 sample()。
 */
import { radToDeg } from './contract.js';

const LINE_COLORS = ['#2f6fed', '#e5457a', '#1f9c94', '#f59e0b'];

export function createCharts({ canvas, resultBox } = {}) {
  const context = canvas ? canvas.getContext('2d') : null;
  let current = { samples: [], config: null };
  let previous = null;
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
    if (resultBox) resultBox.innerHTML = '<p class="empty-hint">运行后显示结果</p>';
  }

  function setCurrent(samples, config) { current = { samples, config }; draw(); }
  function setPrevious(run) { previous = run; draw(); }

  function draw() {
    if (!context) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);

    if (modelId === 'matrix2d') {
      context.fillStyle = '#94a3b8';
      context.font = '13px system-ui, sans-serif';
      context.fillText('矩阵场景的结果显示在右侧结果区', 18, 30);
      return;
    }

    const pad = { left: 52, right: 16, top: 18, bottom: 30 };
    const plotW = Math.max(10, width - pad.left - pad.right);
    const plotH = Math.max(10, height - pad.top - pad.bottom);
    const duration = Math.max(5, (current.config && current.config.measurement.duration) || 30);
    const ids = new Set();
    current.samples.forEach(sample => (sample.objects || []).forEach(item => ids.add(item.id)));
    let maxTheta = 0.2;
    current.samples.forEach(sample => (sample.objects || []).forEach(item => { maxTheta = Math.max(maxTheta, Math.abs(item.theta)); }));
    if (previous && previous.samples) previous.samples.forEach(sample => (sample.objects || []).forEach(item => { maxTheta = Math.max(maxTheta, Math.abs(item.theta)); }));
    const yMax = Math.min(65, Math.ceil(radToDeg(maxTheta) / 5) * 5 + 5);
    const x = (time) => pad.left + (Math.min(duration, time) / duration) * plotW;
    const y = (theta) => pad.top + (1 - (radToDeg(theta) + yMax) / (2 * yMax)) * plotH;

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
      context.fillText(`${value.toFixed(0)}°`, 8, py + 4);
    });
    context.fillText('0 s', pad.left, height - 10);
    context.fillText(`${duration} s`, width - pad.right - 26, height - 10);

    const drawSeries = (samples, config, color, dashed, alpha) => {
      if (!samples || !samples.length || !config) return;
      const byId = new Map();
      samples.forEach((sample) => {
        (sample.objects || []).forEach((item) => {
          if (!byId.has(item.id)) byId.set(item.id, []);
          byId.get(item.id).push([sample.time, item.theta]);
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
        points.forEach(([time, theta], pointIndex) => {
          if (pointIndex === 0) context.moveTo(x(time), y(theta));
          else context.lineTo(x(time), y(theta));
        });
        context.stroke();
        context.setLineDash([]);
        const object = config.objects && config.objects.find(item => item.id === id);
        const label = `${id}${object ? ` · L=${object.params.length.toFixed(2)}m` : ''}`;
        context.fillStyle = stroke;
        context.fillText(label, pad.left + 6 + (index % 2) * 180, pad.top + 14 + Math.floor(index / 2) * 16);
        index += 1;
      });
      context.globalAlpha = 1;
    };

    drawSeries(previous && previous.samples, previous && previous.config, '#94a3b8', true, 0.85);
    drawSeries(current.samples, current.config, null, false, 1);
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

  /** 观测摘要：优先使用 C 模型的精确观测值，无采样时提供理论参考并标明来源 */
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
    if (modelId === 'pendulum') {
      const crossings = new Map();
      current.samples.forEach((item) => {
        (item.objects || []).forEach((object) => {
          if (!crossings.has(object.id)) crossings.set(object.id, []);
          crossings.get(object.id).push({ time: item.time, theta: object.theta, omega: object.omega });
        });
      });
      const sampleObjects = sample && Array.isArray(sample.objects) ? sample.objects : [];
      const configObjects = current.config && Array.isArray(current.config.objects) ? current.config.objects : [];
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
        const measuredFromSeries = times.length >= 2
          ? (times[times.length - 1] - times[0]) / (times.length - 1)
          : null;
        const measured = sampleObj && typeof sampleObj.measuredPeriod === 'number' && Number.isFinite(sampleObj.measuredPeriod)
          ? sampleObj.measuredPeriod
          : measuredFromSeries;
        const object = configObjects.find(item => item.id === id);
        const length = object ? object.params.length : 1;
        const mass = object ? object.params.mass : 1;
        const damping = object ? object.params.damping : 0;
        const theta0 = object ? object.params.theta0 : 0;
        const gravity = current.config ? current.config.environment.gravity : 9.81;
        const theory = sampleObj && typeof sampleObj.theoreticalPeriod === 'number' && Number.isFinite(sampleObj.theoreticalPeriod)
          ? sampleObj.theoreticalPeriod
          : 2 * Math.PI * Math.sqrt(length / gravity);
        const energy = sampleObj ? sampleObj.energy : null;
        const thetaDeg = sampleObj && typeof sampleObj.theta === 'number' ? radToDeg(sampleObj.theta) : null;
        observations.objects.push({
          id, measuredPeriod: measured, theoreticalPeriod: theory,
          energy, length, mass, damping, theta0, gravity, thetaDeg,
          periodSampleWindow: sampleObj ? (sampleObj.periodSampleWindow || null) : null
        });
        if (measured != null) observations.summary.push({ label: `${id} 实测周期`, value: Number(measured.toFixed(3)), unit: 's' });
        observations.summary.push({ label: `${id} 理论周期`, value: Number(theory.toFixed(3)), unit: 's' });
      });
    } else if (sample && sample.objects) {
      sample.objects.forEach((object) => {
        const fallback = computeMatrixFallback(object.matrix);
        const determinant = typeof object.determinant === 'number' ? object.determinant : (fallback ? fallback.determinant : null);
        const areaScale = typeof object.areaScale === 'number' ? object.areaScale : (fallback ? fallback.areaScale : null);
        const rank = typeof object.rank === 'number' ? object.rank : (fallback ? fallback.rank : null);
        const isSingular = typeof object.isSingular === 'boolean' ? object.isSingular : (fallback ? fallback.isSingular : null);
        const isNearlySingular = typeof object.isNearlySingular === 'boolean' ? object.isNearlySingular : (fallback ? fallback.isNearlySingular : false);
        observations.objects.push({
          id: object.id,
          vectors: object.vectors,
          matrix: object.matrix,
          progress: object.progress,
          determinant,
          areaScale,
          rank,
          isSingular,
          isNearlySingular
        });
        if (determinant != null) {
          observations.summary.push({ label: `${object.id} 行列式`, value: formatScalar(determinant), unit: '' });
        }
        if (rank != null) {
          observations.summary.push({ label: `${object.id} 秩`, value: rank, unit: '' });
        }
        if (isSingular != null) {
          observations.summary.push({
            label: `${object.id} 可逆性`,
            value: isSingular ? '奇异（不可逆）' : (isNearlySingular ? '可逆（接近奇异）' : '可逆'),
            unit: ''
          });
        }
        (object.vectors || []).forEach((vector, index) => {
          observations.summary.push({
            label: `${object.id} 向量${index + 1}结果`,
            value: `(${formatScalar(vector.output[0])}, ${formatScalar(vector.output[1])})`,
            unit: ''
          });
        });
      });
    }
    observations.sampledAt = new Date().toISOString();
    return observations;
  }

  function renderResults(sample) {
    if (!resultBox) return;
    if (!sample || !sample.objects) {
      resultBox.innerHTML = '<p class="empty-hint">运行后显示结果</p>';
      return;
    }
    if (modelId === 'matrix2d') {
      const rows = sample.objects.map((object) => {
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
      resultBox.innerHTML = rows;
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
    dispose() { current = { samples: [], config: null }; previous = null; }
  };
}
