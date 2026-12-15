/**
 * 弹簧振子（弹簧小车）计算模型（RK4 固定步长 240 Hz）。
 * 方程：m·x'' + c·x' + k·x = 0
 * 提供位移 x、速度 v、动能 Ek、弹性势能 Ep、总机械能 E、阻尼比 ζ、
 * 理论无阻尼周期 T₀ = 2π√(m/k) 以及过零点线性插值实测周期。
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

export const FIXED_DT = 1 / 240;
export const SPRING_ASSUMPTIONS = Object.freeze([
  '弹簧满足理想胡克定律 F = -k·x（轻质弹簧、线性恢复力）',
  '滑块沿水平光滑轨道运动，阻尼为线性粘滞阻尼 F_d = -c·v',
  '小车质量集中为质点，忽略空气浮力与轨道形变',
  '理论周期公式 T₀ = 2π√(m/k) 适用于无阻尼（c = 0）简谐振动；欠阻尼（0 < ζ < 1）准周期为 T_d = T₀/√(1-ζ²)'
]);

function deriv(x, v, k, c, m) {
  return { dx: v, dv: (-k * x - c * v) / m };
}

function rk4Step(x, v, k, c, m, dt) {
  const k1 = deriv(x, v, k, c, m);
  const k2 = deriv(x + 0.5 * dt * k1.dx, v + 0.5 * dt * k1.dv, k, c, m);
  const k3 = deriv(x + 0.5 * dt * k2.dx, v + 0.5 * dt * k2.dv, k, c, m);
  const k4 = deriv(x + dt * k3.dx, v + dt * k3.dv, k, c, m);
  return {
    x: x + (dt / 6) * (k1.dx + 2 * k2.dx + 2 * k3.dx + k4.dx),
    v: v + (dt / 6) * (k1.dv + 2 * k2.dv + 2 * k3.dv + k4.dv)
  };
}

function computeEnergies(x, v, m, k) {
  const kineticEnergy = normalizeZero(0.5 * m * v * v);
  const potentialEnergy = normalizeZero(0.5 * k * x * x);
  return { kineticEnergy, potentialEnergy, energy: normalizeZero(kineticEnergy + potentialEnergy) };
}

function dampingRegime(zeta) {
  if (zeta === 0) return 'undamped';
  if (zeta < 1 - 1e-6) return 'underdamped';
  if (Math.abs(zeta - 1) <= 1e-6) return 'critically-damped';
  return 'overdamped';
}

function createEntry(obj) {
  const { mass, stiffness, damping, x0, v0 } = obj.params;
  const omega0 = Math.sqrt(stiffness / mass);
  const theoreticalPeriod = (2 * Math.PI) / omega0;
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const dampedPeriod = zeta > 0 && zeta < 1 ? theoreticalPeriod / Math.sqrt(1 - zeta * zeta) : null;
  return {
    id: obj.id,
    position: obj.position.slice(),
    mass,
    stiffness,
    damping,
    x: x0,
    v: v0,
    omega0,
    zeta,
    regime: dampingRegime(zeta),
    theoreticalPeriod,
    dampedPeriod,
    crossings: []
  };
}

export function createSpringCartModel(rawScene) {
  const scene = validateScene(rawScene);
  if (scene.modelId !== 'spring-cart') {
    throw createValidationError('modelId', 'MODEL_MISMATCH', `期望模型 spring-cart，实际为 ${scene.modelId}`);
  }

  const signature = sceneSignature(scene);
  let entries = scene.objects.map(createEntry);
  let time = 0;
  let carry = 0;
  let stepCount = 0;
  let disposed = false;

  function ensureActive(action) {
    if (disposed) {
      throw createValidationError('model', 'MODEL_DISPOSED', `弹簧振子模型已释放，无法执行 ${action}`);
    }
  }

  function advanceFixedStep() {
    const tPrev = time;
    const tNext = normalizeZero((stepCount + 1) * FIXED_DT);
    for (const entry of entries) {
      const prevX = entry.x;
      const prevV = entry.v;
      const next = rk4Step(prevX, prevV, entry.stiffness, entry.damping, entry.mass, FIXED_DT);
      entry.x = next.x;
      entry.v = next.v;

      // 正向过零点检测（x 从 <=0 穿过 0 到 >0，且速度 > 0）
      if (prevX <= 0 && next.x > 0 && (prevV > 1e-9 || next.v > 1e-9)) {
        const denom = next.x - prevX;
        const frac = denom > 0 ? Math.max(0, Math.min(1, -prevX / denom)) : 0;
        const tCross = tPrev + frac * FIXED_DT;
        if (!entry.crossings.length || tCross - entry.crossings[entry.crossings.length - 1] > 0.05) {
          entry.crossings.push(tCross);
          if (entry.crossings.length > 64) entry.crossings.shift();
        }
      }
    }
    stepCount += 1;
    time = tNext;
  }

  function buildObjectSample(entry) {
    const { kineticEnergy, potentialEnergy, energy } = computeEnergies(entry.x, entry.v, entry.mass, entry.stiffness);
    const hasMeasured = entry.crossings.length >= 2;
    const measuredPeriod = hasMeasured
      ? (entry.crossings[entry.crossings.length - 1] - entry.crossings[0]) / (entry.crossings.length - 1)
      : null;
    const latestPeriod = hasMeasured
      ? entry.crossings[entry.crossings.length - 1] - entry.crossings[entry.crossings.length - 2]
      : null;

    return {
      id: entry.id,
      position: entry.position.slice(),
      x: normalizeZero(entry.x),
      v: normalizeZero(entry.v),
      mass: entry.mass,
      stiffness: entry.stiffness,
      damping: entry.damping,
      omega0: normalizeZero(entry.omega0),
      dampingRatio: normalizeZero(entry.zeta),
      regime: entry.regime,
      energy,
      kineticEnergy,
      potentialEnergy,
      measuredPeriod,
      latestPeriod,
      periodStatus: hasMeasured ? 'measured' : 'pending',
      periodSource: 'simulation',
      crossingCount: entry.crossings.length,
      theoreticalPeriod: normalizeZero(entry.theoreticalPeriod),
      dampedPeriod: entry.dampedPeriod !== null ? normalizeZero(entry.dampedPeriod) : null,
      theoreticalFormula: 'T₀ = 2π√(m/k)',
      theoreticalSource: 'harmonic-theory'
    };
  }

  return {
    modelId: 'spring-cart',
    modelVersion: MODEL_VERSION,

    step(dtSeconds) {
      ensureActive('step');
      const dt = assertFiniteDt(dtSeconds);
      if (dt === 0) return;
      carry += dt;
      while (carry + 1e-12 >= FIXED_DT) {
        advanceFixedStep();
        carry = Math.max(0, carry - FIXED_DT);
      }
      carry = normalizeZero(carry);
    },

    sample() {
      ensureActive('sample');
      return deepClone({
        source: 'simulation',
        modelId: 'spring-cart',
        modelVersion: MODEL_VERSION,
        time,
        stepCount,
        fixedDt: FIXED_DT,
        objects: entries.map(buildObjectSample)
      });
    },

    snapshot() {
      ensureActive('snapshot');
      return deepClone({
        schemaVersion: SCHEMA_VERSION,
        modelId: 'spring-cart',
        modelVersion: MODEL_VERSION,
        signature,
        scene,
        time,
        carry,
        stepCount,
        state: entries.map((e) => ({
          id: e.id,
          x: e.x,
          v: e.v,
          crossings: e.crossings.slice()
        }))
      });
    },

    restore(snapshot) {
      ensureActive('restore');
      if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
        throw createValidationError('snapshot', 'INVALID_SNAPSHOT', '快照必须是对象');
      }
      if (snapshot.modelId !== 'spring-cart') {
        throw createValidationError('snapshot.modelId', 'SNAPSHOT_MODEL_MISMATCH', `快照模型不匹配：期望 spring-cart，实际为 ${snapshot.modelId}`);
      }
      if (snapshot.modelVersion !== MODEL_VERSION) {
        throw createValidationError('snapshot.modelVersion', 'SNAPSHOT_VERSION_MISMATCH', `快照版本不匹配：期望 ${MODEL_VERSION}`);
      }
      if (typeof snapshot.signature !== 'string' || snapshot.signature !== signature) {
        throw createValidationError('snapshot.signature', 'SNAPSHOT_CONFIG_MISMATCH', '快照配置签名与当前弹簧场景不匹配');
      }
      if (!isFiniteNumber(snapshot.time) || snapshot.time < 0 || !isFiniteNumber(snapshot.carry) || snapshot.carry < 0 || !Number.isInteger(snapshot.stepCount) || snapshot.stepCount < 0) {
        throw createValidationError('snapshot', 'INVALID_SNAPSHOT_STATE', '快照时间或步数状态非法');
      }
      if (!Array.isArray(snapshot.state) || snapshot.state.length !== entries.length) {
        throw createValidationError('snapshot.state', 'INVALID_SNAPSHOT_STATE', '快照对象状态数量不匹配');
      }
      const stateById = new Map(snapshot.state.map((s) => [s && s.id, s]));
      for (const entry of entries) {
        const s = stateById.get(entry.id);
        if (!s || !isFiniteNumber(s.x) || !isFiniteNumber(s.v) || !Array.isArray(s.crossings)) {
          throw createValidationError('snapshot.state', 'INVALID_SNAPSHOT_STATE', `快照对象 ${entry.id} 状态无效`);
        }
      }
      for (const entry of entries) {
        const s = stateById.get(entry.id);
        entry.x = normalizeZero(s.x);
        entry.v = normalizeZero(s.v);
        entry.crossings = s.crossings.filter(isFiniteNumber);
      }
      time = normalizeZero(snapshot.time);
      carry = normalizeZero(snapshot.carry);
      stepCount = snapshot.stepCount;
    },

    reset() {
      ensureActive('reset');
      entries = scene.objects.map(createEntry);
      time = 0;
      carry = 0;
      stepCount = 0;
    },

    dispose() {
      disposed = true;
    }
  };
}
