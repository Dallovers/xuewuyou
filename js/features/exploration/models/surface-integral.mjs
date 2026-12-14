/**
 * 二元曲面与二重积分数值模型（高等数学）。
 * 使用白名单平滑解析曲面，计算 [xMin, xMax] × [yMin, yMax] 上的 N×N 中点黎曼和，
 * 并与解析/高精度参考积分值对照输出绝对误差与相对误差。
 */

import {
  MODEL_VERSION,
  SCHEMA_VERSION,
  assertFiniteDt,
  createValidationError,
  deepClone,
  isFiniteNumber,
  normalizeZero,
  sceneSignature,
  validateScene
} from './contract-guard.mjs';

export const TRANSITION_DURATION = 2.0;

// 12 点高斯-勒让德求积节点与权重（用于 gaussian 曲面高精度参考值，误差 < 1e-12）
const GL12_NODES = [
  -0.9815606342467192, -0.9041172563704749, -0.7699026741943047, -0.5873179542866175,
  -0.3678314989981802, -0.1252334085114689, 0.1252334085114689, 0.3678314989981802,
  0.5873179542866175, 0.7699026741943047, 0.9041172563704749, 0.9815606342467192
];
const GL12_WEIGHTS = [
  0.0471753363865118, 0.1069393259953184, 0.1600783285433462, 0.2031674267230659,
  0.2334925365383548, 0.2491470458134028, 0.2491470458134028, 0.2334925365383548,
  0.2031674267230659, 0.1600783285433462, 0.1069393259953184, 0.0471753363865118
];

function gaussIntegral1D(fn, a, b) {
  const mid = 0.5 * (a + b);
  const half = 0.5 * (b - a);
  let sum = 0;
  for (let i = 0; i < GL12_NODES.length; i += 1) {
    sum += GL12_WEIGHTS[i] * fn(mid + half * GL12_NODES[i]);
  }
  return half * sum;
}

export const SURFACE_FUNCTIONS = Object.freeze({
  paraboloid: {
    id: 'paraboloid',
    label: '椭圆抛物面 z = (x² + y²) / 3',
    formula: 'z = (x² + y²) / 3',
    eval(x, y) { return (x * x + y * y) / 3; },
    exactIntegral(xMin, xMax, yMin, yMax) {
      const dx = xMax - xMin;
      const dy = yMax - yMin;
      const ix2 = (xMax ** 3 - xMin ** 3) / 3;
      const iy2 = (yMax ** 3 - yMin ** 3) / 3;
      return (ix2 * dy + dx * iy2) / 3;
    },
    exactSource: 'analytic-exact'
  },
  saddle: {
    id: 'saddle',
    label: '双曲抛物面（马鞍面）z = (x² - y²) / 3',
    formula: 'z = (x² - y²) / 3',
    eval(x, y) { return (x * x - y * y) / 3; },
    exactIntegral(xMin, xMax, yMin, yMax) {
      const dx = xMax - xMin;
      const dy = yMax - yMin;
      const ix2 = (xMax ** 3 - xMin ** 3) / 3;
      const iy2 = (yMax ** 3 - yMin ** 3) / 3;
      return (ix2 * dy - dx * iy2) / 3;
    },
    exactSource: 'analytic-exact'
  },
  gaussian: {
    id: 'gaussian',
    label: '二维高斯钟形面 z = 2·exp(-(x²+y²)/2)',
    formula: 'z = 2·exp(-(x² + y²) / 2)',
    eval(x, y) { return 2 * Math.exp(-0.5 * (x * x + y * y)); },
    exactIntegral(xMin, xMax, yMin, yMax) {
      const ix = gaussIntegral1D((x) => Math.exp(-0.5 * x * x), xMin, xMax);
      const iy = gaussIntegral1D((y) => Math.exp(-0.5 * y * y), yMin, yMax);
      return 2 * ix * iy;
    },
    exactSource: 'gauss-legendre-reference'
  },
  wave: {
    id: 'wave',
    label: '三角波动曲面 z = sin(x)·cos(y) + 1.2',
    formula: 'z = sin(x)·cos(y) + 1.2',
    eval(x, y) { return Math.sin(x) * Math.cos(y) + 1.2; },
    exactIntegral(xMin, xMax, yMin, yMax) {
      const isin = -Math.cos(xMax) + Math.cos(xMin);
      const icos = Math.sin(yMax) - Math.sin(yMin);
      return isin * icos + 1.2 * (xMax - xMin) * (yMax - yMin);
    },
    exactSource: 'analytic-exact'
  }
});

export function evaluateSurface(fnId, x, y) {
  const spec = SURFACE_FUNCTIONS[fnId];
  return spec ? spec.eval(x, y) : 0;
}

function computeEntry(obj) {
  const { fnId, xMin, xMax, yMin, yMax, gridN } = obj.params;
  const spec = SURFACE_FUNCTIONS[fnId];
  const dx = (xMax - xMin) / gridN;
  const dy = (yMax - yMin) / gridN;
  const cellArea = dx * dy;
  const cells = [];
  let riemannSum = 0;

  for (let i = 0; i < gridN; i += 1) {
    const cx = xMin + (i + 0.5) * dx;
    for (let j = 0; j < gridN; j += 1) {
      const cy = yMin + (j + 0.5) * dy;
      const z = normalizeZero(spec.eval(cx, cy));
      const volume = normalizeZero(z * cellArea);
      riemannSum += volume;
      cells.push({ cx: normalizeZero(cx), cy: normalizeZero(cy), z, volume });
    }
  }

  riemannSum = normalizeZero(riemannSum);
  const referenceIntegral = normalizeZero(spec.exactIntegral(xMin, xMax, yMin, yMax));
  const absError = normalizeZero(Math.abs(riemannSum - referenceIntegral));
  const relErrorPercent = Math.abs(referenceIntegral) > 1e-12
    ? normalizeZero((absError / Math.abs(referenceIntegral)) * 100)
    : null;

  return {
    id: obj.id,
    position: obj.position.slice(),
    fnId,
    label: spec.label,
    formula: spec.formula,
    xMin,
    xMax,
    yMin,
    yMax,
    gridN,
    dx: normalizeZero(dx),
    dy: normalizeZero(dy),
    domainArea: normalizeZero((xMax - xMin) * (yMax - yMin)),
    cells,
    riemannSum,
    referenceIntegral,
    exactSource: spec.exactSource,
    absError,
    relErrorPercent
  };
}

export function createSurfaceIntegralModel(rawScene) {
  const scene = validateScene(rawScene);
  if (scene.modelId !== 'surface-integral') {
    throw createValidationError('modelId', 'MODEL_MISMATCH', `期望模型 surface-integral，实际为 ${scene.modelId}`);
  }

  const signature = sceneSignature(scene);
  let entries = scene.objects.map(computeEntry);
  let time = 0;
  let disposed = false;

  function ensureActive(action) {
    if (disposed) {
      throw createValidationError('model', 'MODEL_DISPOSED', `二重积分模型已释放，无法执行 ${action}`);
    }
  }

  function buildObjectSample(entry, progress) {
    const activeCount = progress <= 0
      ? entry.cells.length
      : Math.max(1, Math.min(entry.cells.length, Math.round(entry.cells.length * progress)));
    let partialSum = 0;
    for (let i = 0; i < activeCount; i += 1) partialSum += entry.cells[i].volume;

    return {
      id: entry.id,
      position: entry.position.slice(),
      fnId: entry.fnId,
      label: entry.label,
      formula: entry.formula,
      xMin: entry.xMin,
      xMax: entry.xMax,
      yMin: entry.yMin,
      yMax: entry.yMax,
      gridN: entry.gridN,
      dx: entry.dx,
      dy: entry.dy,
      domainArea: entry.domainArea,
      totalCells: entry.cells.length,
      activeCells: activeCount,
      progress,
      partialRiemannSum: normalizeZero(partialSum),
      riemannSum: entry.riemannSum,
      referenceIntegral: entry.referenceIntegral,
      exactSource: entry.exactSource,
      absError: entry.absError,
      relErrorPercent: entry.relErrorPercent,
      cells: entry.cells
    };
  }

  return {
    modelId: 'surface-integral',
    modelVersion: MODEL_VERSION,

    step(dtSeconds) {
      ensureActive('step');
      const dt = assertFiniteDt(dtSeconds);
      if (dt === 0) return;
      time = normalizeZero(time + dt);
    },

    sample() {
      ensureActive('sample');
      const progress = Math.min(1, time / TRANSITION_DURATION);
      return deepClone({
        source: 'simulation',
        modelId: 'surface-integral',
        modelVersion: MODEL_VERSION,
        time,
        transitionDuration: TRANSITION_DURATION,
        objects: entries.map((e) => buildObjectSample(e, progress))
      });
    },

    snapshot() {
      ensureActive('snapshot');
      return deepClone({
        schemaVersion: SCHEMA_VERSION,
        modelId: 'surface-integral',
        modelVersion: MODEL_VERSION,
        signature,
        scene,
        time,
        carry: 0,
        progress: Math.min(1, time / TRANSITION_DURATION),
        state: entries.map((e) => ({ id: e.id }))
      });
    },

    restore(snapshot) {
      ensureActive('restore');
      if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
        throw createValidationError('snapshot', 'INVALID_SNAPSHOT', '快照必须是对象');
      }
      if (snapshot.modelId !== 'surface-integral') {
        throw createValidationError('snapshot.modelId', 'SNAPSHOT_MODEL_MISMATCH', `快照模型不匹配：实际为 ${snapshot.modelId}`);
      }
      if (snapshot.modelVersion !== MODEL_VERSION) {
        throw createValidationError('snapshot.modelVersion', 'SNAPSHOT_VERSION_MISMATCH', '快照版本不匹配');
      }
      if (typeof snapshot.signature !== 'string' || snapshot.signature !== signature) {
        throw createValidationError('snapshot.signature', 'SNAPSHOT_CONFIG_MISMATCH', '快照配置签名与当前曲面积分场景不匹配');
      }
      if (!isFiniteNumber(snapshot.time) || snapshot.time < 0) {
        throw createValidationError('snapshot.time', 'INVALID_SNAPSHOT_STATE', '快照仿真时间非法');
      }
      time = normalizeZero(snapshot.time);
    },

    reset() {
      ensureActive('reset');
      entries = scene.objects.map(computeEntry);
      time = 0;
    },

    dispose() {
      disposed = true;
    }
  };
}
