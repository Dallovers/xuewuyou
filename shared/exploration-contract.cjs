'use strict';

/**
 * 学无忧 · 自主探究工作区共享协议（A01）
 * 覆盖 pendulum 与 matrix2d 的场景校验、默认值规范化、原子配置操作、
 * 计划校验、尺度归一化矩阵分析以及基于配置/理论/观测的证据构建。
 */

const SCHEMA_VERSION = 1;
const MODEL_VERSION = 1;
const MAX_OBJECTS = 4;
const MAX_OPERATIONS = 16;
const MAX_DURATION = 30;
const MAX_TITLE_LENGTH = 80;
const MAX_NOTE_LENGTH = 10000;
const POSITION_MIN = -5;
const POSITION_MAX = 5;
const MATRIX_MIN = -5;
const MATRIX_MAX = 5;
const THETA0_BOUNDARY_EPSILON = 1e-9;
const SINGULAR_EPSILON = 1e-12;
const NEAR_SINGULAR_EPSILON = 1e-9;
const DEG = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MODEL_SPECS = Object.freeze({
  pendulum: {
    label: '单摆',
    params: {
      length: { label: '摆长', unit: 'm', min: 0.1, max: 3 },
      mass: { label: '质量', unit: 'kg', min: 0.1, max: 5 },
      theta0: { label: '初始角', unit: 'rad', min: -Math.PI / 3, max: Math.PI / 3, display: 'deg' },
      omega0: { label: '初始角速度', unit: 'rad/s', min: -10, max: 10 },
      damping: { label: '阻尼系数', unit: 's⁻¹', min: 0, max: 1 }
    },
    environment: {
      gravity: { label: '重力加速度', unit: 'm/s²', min: 0.5, max: 20 }
    },
    defaults: { length: 1, mass: 1, theta0: 10 * DEG, omega0: 0, damping: 0 }
  },
  matrix2d: {
    label: '二维矩阵变换',
    params: {
      matrix: { label: '变换矩阵', unit: '2×2', type: 'matrix' },
      vectors: { label: '输入向量', unit: '二维', type: 'vectors' }
    },
    environment: {},
    defaults: { matrix: [[0, -1], [1, 0]], vectors: [[1, 0], [0, 1]] }
  }
});

const PENDULUM_PARAM_KEYS = new Set(Object.keys(MODEL_SPECS.pendulum.params));
const MATRIX_PARAM_KEYS = new Set(Object.keys(MODEL_SPECS.matrix2d.params));

class ContractError extends Error {
  constructor(field, code, message, statusCode = 400) {
    super(message);
    this.name = 'ContractError';
    this.field = field;
    this.code = code;
    this.statusCode = statusCode;
  }
}

function fail(field, code, message) {
  throw new ContractError(field, code, message, 400);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeZero(value) {
  return Object.is(value, -0) || value === 0 ? 0 : value;
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function degToRad(deg) {
  return deg * DEG;
}

function radToDeg(rad) {
  return rad * RAD_TO_DEG;
}

function assertRange(value, min, max, field, label, unit = '', epsilon = 0) {
  if (!isFiniteNumber(value)) {
    fail(field, 'INVALID_NUMBER', `${label}必须是有限实数`);
  }
  if (value < min - epsilon || value > max + epsilon) {
    const unitSuffix = unit ? ` ${unit}` : '';
    fail(field, 'OUT_OF_RANGE', `${label}超出允许范围 [${min}, ${max}]${unitSuffix}，当前值为 ${value}`);
  }
  const clamped = Math.max(min, Math.min(max, value));
  return normalizeZero(clamped);
}

function assertNoUnknownKeys(obj, allowed, prefix, code) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      fail(`${prefix}.${key}`, code, `存在未定义字段：${key}`);
    }
  }
}

function validatePosition(position, field) {
  if (!Array.isArray(position) || position.length !== 3) {
    fail(field, 'INVALID_POSITION', '位置必须是长度为 3 的数组 [x, y, z]');
  }
  return position.map((coord, idx) =>
    assertRange(coord, POSITION_MIN, POSITION_MAX, `${field}[${idx}]`, `位置分量[${idx}]`, 'm')
  );
}

function validateMatrix(matrix, field) {
  if (!Array.isArray(matrix) || matrix.length !== 2) {
    fail(field, 'INVALID_MATRIX', '变换矩阵必须是 2×2 二维数组');
  }
  return matrix.map((row, r) => {
    if (!Array.isArray(row) || row.length !== 2) {
      fail(`${field}[${r}]`, 'INVALID_MATRIX', `变换矩阵第 ${r + 1} 行必须是长度为 2 的数组`);
    }
    return row.map((val, c) =>
      assertRange(val, MATRIX_MIN, MATRIX_MAX, `${field}[${r}][${c}]`, `矩阵元素[${r}][${c}]`)
    );
  });
}

function validateVectors(vectors, field) {
  if (!Array.isArray(vectors) || vectors.length < 1 || vectors.length > MAX_OBJECTS) {
    fail(field, 'INVALID_VECTORS', `输入向量数量必须在 1 到 ${MAX_OBJECTS} 之间`);
  }
  return vectors.map((vec, i) => {
    if (!Array.isArray(vec) || vec.length !== 2) {
      fail(`${field}[${i}]`, 'INVALID_VECTORS', `第 ${i + 1} 个向量必须是长度为 2 的数组 [x, y]`);
    }
    return vec.map((coord, j) =>
      assertRange(coord, MATRIX_MIN, MATRIX_MAX, `${field}[${i}][${j}]`, `向量[${i}][${j}]`)
    );
  });
}

function validatePendulumParams(params, prefix) {
  if (!isPlainObject(params)) {
    fail(prefix, 'INVALID_PARAMS', '单摆参数必须是对象');
  }
  assertNoUnknownKeys(params, PENDULUM_PARAM_KEYS, prefix, 'UNKNOWN_PARAM');

  const out = {};
  for (const key of ['length', 'mass', 'omega0', 'damping']) {
    if (!Object.prototype.hasOwnProperty.call(params, key)) {
      fail(`${prefix}.${key}`, 'MISSING_PARAM', `缺少单摆参数：${key}`);
    }
    const spec = MODEL_SPECS.pendulum.params[key];
    out[key] = assertRange(params[key], spec.min, spec.max, `${prefix}.${key}`, spec.label, spec.unit);
  }

  if (!Object.prototype.hasOwnProperty.call(params, 'theta0')) {
    fail(`${prefix}.theta0`, 'MISSING_PARAM', '缺少单摆参数：theta0');
  }
  const thetaSpec = MODEL_SPECS.pendulum.params.theta0;
  out.theta0 = assertRange(
    params.theta0,
    thetaSpec.min,
    thetaSpec.max,
    `${prefix}.theta0`,
    thetaSpec.label,
    thetaSpec.unit,
    THETA0_BOUNDARY_EPSILON
  );
  return out;
}

function validateMatrixParams(params, prefix) {
  if (!isPlainObject(params)) {
    fail(prefix, 'INVALID_PARAMS', '矩阵参数必须是对象');
  }
  assertNoUnknownKeys(params, MATRIX_PARAM_KEYS, prefix, 'UNKNOWN_PARAM');
  if (!Object.prototype.hasOwnProperty.call(params, 'matrix')) {
    fail(`${prefix}.matrix`, 'MISSING_PARAM', '缺少矩阵参数：matrix');
  }
  if (!Object.prototype.hasOwnProperty.call(params, 'vectors')) {
    fail(`${prefix}.vectors`, 'MISSING_PARAM', '缺少矩阵参数：vectors');
  }
  return {
    matrix: validateMatrix(params.matrix, `${prefix}.matrix`),
    vectors: validateVectors(params.vectors, `${prefix}.vectors`)
  };
}

function createDefaultScene(modelId = 'pendulum', title = '自主探究') {
  if (modelId !== 'pendulum' && modelId !== 'matrix2d') {
    fail('modelId', 'UNSUPPORTED_MODEL', `不支持的模型：${modelId}，当前仅支持 pendulum 和 matrix2d`);
  }
  const safeTitle = typeof title === 'string' && title.trim() ? title.trim().slice(0, MAX_TITLE_LENGTH) : '自主探究';
  if (modelId === 'pendulum') {
    return {
      schemaVersion: SCHEMA_VERSION,
      title: safeTitle,
      modelId: 'pendulum',
      modelVersion: MODEL_VERSION,
      objects: [
        {
          id: 'pendulum-1',
          kind: 'pendulum',
          position: [-1, 0, 0],
          params: { ...MODEL_SPECS.pendulum.defaults, length: 1, theta0: 10 * DEG }
        },
        {
          id: 'pendulum-2',
          kind: 'pendulum',
          position: [1, 0, 0],
          params: { ...MODEL_SPECS.pendulum.defaults, length: 2, theta0: 10 * DEG }
        }
      ],
      environment: { gravity: 9.81 },
      measurement: { duration: 30, sampleHz: 30 }
    };
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    title: safeTitle,
    modelId: 'matrix2d',
    modelVersion: MODEL_VERSION,
    objects: [
      {
        id: 'matrix-1',
        kind: 'matrix2d',
        position: [0, 0, 0],
        params: cloneJson(MODEL_SPECS.matrix2d.defaults)
      }
    ],
    environment: {},
    measurement: { duration: 5, sampleHz: 30 }
  };
}

/**
 * 严格校验场景描述并返回规范化深拷贝。
 */
function validateScene(scene) {
  if (!isPlainObject(scene)) {
    fail('scene', 'INVALID_SCENE', '场景描述必须是对象');
  }
  if (scene.schemaVersion !== SCHEMA_VERSION) {
    fail('schemaVersion', 'UNSUPPORTED_SCHEMA', `仅支持 schemaVersion=${SCHEMA_VERSION}`);
  }
  if (typeof scene.title !== 'string') {
    fail('title', 'INVALID_TITLE', '标题必须是字符串');
  }
  const trimmedTitle = scene.title.trim();
  if (trimmedTitle.length < 1 || scene.title.length > MAX_TITLE_LENGTH) {
    fail('title', 'INVALID_TITLE', `标题长度必须在 1 到 ${MAX_TITLE_LENGTH} 字符之间`);
  }
  if (scene.modelId !== 'pendulum' && scene.modelId !== 'matrix2d') {
    fail('modelId', 'UNSUPPORTED_MODEL', `不支持的模型：${scene.modelId}，当前仅支持 pendulum 和 matrix2d`);
  }
  if (scene.modelVersion !== MODEL_VERSION) {
    fail('modelVersion', 'UNSUPPORTED_MODEL_VERSION', `当前仅支持 modelVersion=${MODEL_VERSION}`);
  }
  if (!Array.isArray(scene.objects) || scene.objects.length < 1 || scene.objects.length > MAX_OBJECTS) {
    fail('objects', 'INVALID_OBJECTS', `组件数量必须在 1 到 ${MAX_OBJECTS} 之间`);
  }

  const seenIds = new Set();
  const normalizedObjects = scene.objects.map((obj, index) => {
    const prefix = `objects[${index}]`;
    if (!isPlainObject(obj)) {
      fail(prefix, 'INVALID_OBJECT', '组件必须是对象');
    }
    if (typeof obj.id !== 'string' || !obj.id.trim()) {
      fail(`${prefix}.id`, 'INVALID_OBJECT_ID', '组件 ID 必须是非空字符串');
    }
    const id = obj.id.trim();
    if (seenIds.has(id)) {
      fail(`${prefix}.id`, 'DUPLICATE_OBJECT_ID', `组件 ID 重复：${id}`);
    }
    seenIds.add(id);
    if (obj.kind !== scene.modelId) {
      fail(`${prefix}.kind`, 'KIND_MISMATCH', `组件类型必须与场景 modelId（${scene.modelId}）一致`);
    }
    const position = validatePosition(obj.position, `${prefix}.position`);
    const params =
      scene.modelId === 'pendulum'
        ? validatePendulumParams(obj.params, `${prefix}.params`)
        : validateMatrixParams(obj.params, `${prefix}.params`);
    return { id, kind: scene.modelId, position, params };
  });

  if (!isPlainObject(scene.environment)) {
    fail('environment', 'INVALID_ENVIRONMENT', 'environment 必须是对象');
  }
  let environment;
  if (scene.modelId === 'pendulum') {
    assertNoUnknownKeys(scene.environment, new Set(['gravity']), 'environment', 'UNKNOWN_ENVIRONMENT_KEY');
    if (!Object.prototype.hasOwnProperty.call(scene.environment, 'gravity')) {
      fail('environment.gravity', 'MISSING_PARAM', '单摆场景缺少 environment.gravity');
    }
    const gSpec = MODEL_SPECS.pendulum.environment.gravity;
    environment = {
      gravity: assertRange(scene.environment.gravity, gSpec.min, gSpec.max, 'environment.gravity', gSpec.label, gSpec.unit)
    };
  } else {
    assertNoUnknownKeys(scene.environment, new Set(), 'environment', 'UNKNOWN_ENVIRONMENT_KEY');
    environment = {};
  }

  if (!isPlainObject(scene.measurement)) {
    fail('measurement', 'INVALID_MEASUREMENT', 'measurement 必须是对象');
  }
  const duration = assertRange(scene.measurement.duration, 1, MAX_DURATION, 'measurement.duration', '采样时长', 's');
  const sampleHz = assertRange(scene.measurement.sampleHz, 1, 120, 'measurement.sampleHz', '采样频率', 'Hz');

  return {
    schemaVersion: SCHEMA_VERSION,
    title: trimmedTitle,
    modelId: scene.modelId,
    modelVersion: MODEL_VERSION,
    objects: normalizedObjects,
    environment,
    measurement: { duration, sampleHz }
  };
}

/**
 * 填充安全缺省字段后再执行严格校验（用于规范化外部草稿或 AI replace 场景）。
 */
function normalizeScene(rawScene) {
  if (!isPlainObject(rawScene)) {
    fail('scene', 'INVALID_SCENE', '场景描述必须是对象');
  }
  const modelId = rawScene.modelId;
  if (modelId !== 'pendulum' && modelId !== 'matrix2d') {
    fail('modelId', 'UNSUPPORTED_MODEL', `不支持的模型：${modelId}，当前仅支持 pendulum 和 matrix2d`);
  }
  const defaults = MODEL_SPECS[modelId].defaults;
  const candidate = {
    schemaVersion: rawScene.schemaVersion === undefined ? SCHEMA_VERSION : rawScene.schemaVersion,
    title: rawScene.title === undefined ? (modelId === 'pendulum' ? '单摆探究' : '矩阵变换探究') : rawScene.title,
    modelId,
    modelVersion: rawScene.modelVersion === undefined ? MODEL_VERSION : rawScene.modelVersion,
    objects: Array.isArray(rawScene.objects)
      ? rawScene.objects.map((obj, idx) => {
          if (!isPlainObject(obj)) return obj;
          const posDefault = modelId === 'pendulum' ? [idx === 0 ? -1 : idx === 1 ? 1 : (idx - 1) * 1.2, 0, 0] : [0, 0, 0];
          const params = isPlainObject(obj.params) ? { ...cloneJson(defaults), ...obj.params } : obj.params;
          return {
            id: obj.id === undefined ? `${modelId}-${idx + 1}` : obj.id,
            kind: obj.kind === undefined ? modelId : obj.kind,
            position: obj.position === undefined ? posDefault : obj.position,
            params
          };
        })
      : rawScene.objects,
    environment:
      rawScene.environment === undefined
        ? (modelId === 'pendulum' ? { gravity: 9.81 } : {})
        : rawScene.environment,
    measurement:
      rawScene.measurement === undefined
        ? { duration: modelId === 'pendulum' ? 30 : 5, sampleHz: 30 }
        : {
            duration: rawScene.measurement.duration === undefined ? (modelId === 'pendulum' ? 30 : 5) : rawScene.measurement.duration,
            sampleHz: rawScene.measurement.sampleHz === undefined ? 30 : rawScene.measurement.sampleHz
          }
  };
  return validateScene(candidate);
}

function nextObjectId(scene) {
  const prefix = scene.modelId === 'pendulum' ? 'pendulum' : 'matrix';
  let idx = 1;
  while (scene.objects.some((item) => item.id === `${prefix}-${idx}`)) idx += 1;
  return `${prefix}-${idx}`;
}

/**
 * 原子应用配置操作：先在副本上逐条校验并执行，任意步骤失败则抛错且不污染原场景。
 */
function applyOperations(scene, operations) {
  const draft = validateScene(scene);
  if (!Array.isArray(operations)) {
    fail('operations', 'INVALID_OPERATIONS', 'operations 必须是数组');
  }
  if (operations.length > MAX_OPERATIONS) {
    fail('operations', 'TOO_MANY_OPERATIONS', `单次最多允许 ${MAX_OPERATIONS} 个操作`);
  }

  operations.forEach((op, index) => {
    const prefix = `operations[${index}]`;
    if (!isPlainObject(op) || typeof op.type !== 'string') {
      fail(prefix, 'INVALID_OPERATION', '每条操作必须是包含 type 的对象');
    }

    const findTarget = () => {
      if (typeof op.targetId !== 'string' || !op.targetId.trim()) {
        fail(`${prefix}.targetId`, 'INVALID_OBJECT_ID', '缺少有效的 targetId');
      }
      const target = draft.objects.find((item) => item.id === op.targetId);
      if (!target) {
        fail(`${prefix}.targetId`, 'TARGET_NOT_FOUND', `找不到组件：${op.targetId}`);
      }
      return target;
    };

    switch (op.type) {
      case 'set-param': {
        const target = findTarget();
        const spec = MODEL_SPECS[draft.modelId].params[op.name];
        if (!spec) {
          fail(`${prefix}.name`, 'UNKNOWN_PARAM', `模型 ${draft.modelId} 未定义参数：${op.name}`);
        }
        if (spec.type === 'matrix') {
          target.params.matrix = validateMatrix(op.value, `${prefix}.value`);
        } else if (spec.type === 'vectors') {
          target.params.vectors = validateVectors(op.value, `${prefix}.value`);
        } else {
          const eps = op.name === 'theta0' ? THETA0_BOUNDARY_EPSILON : 0;
          target.params[op.name] = assertRange(op.value, spec.min, spec.max, `${prefix}.value`, spec.label, spec.unit, eps);
        }
        break;
      }
      case 'set-environment': {
        const spec = MODEL_SPECS[draft.modelId].environment[op.name];
        if (!spec) {
          fail(`${prefix}.name`, 'UNKNOWN_ENVIRONMENT_KEY', `模型 ${draft.modelId} 未定义环境参数：${op.name}`);
        }
        draft.environment[op.name] = assertRange(op.value, spec.min, spec.max, `${prefix}.value`, spec.label, spec.unit);
        break;
      }
      case 'set-position': {
        const target = findTarget();
        target.position = validatePosition(op.position, `${prefix}.position`);
        break;
      }
      case 'add-object': {
        if (draft.objects.length >= MAX_OBJECTS) {
          fail(prefix, 'MAX_OBJECTS_EXCEEDED', `组件数量已达上限 ${MAX_OBJECTS}`);
        }
        if (!isPlainObject(op.object)) {
          fail(`${prefix}.object`, 'INVALID_OBJECT', 'add-object 需要有效的 object 对象');
        }
        const rawObj = op.object;
        const id = typeof rawObj.id === 'string' && rawObj.id.trim() ? rawObj.id.trim() : nextObjectId(draft);
        if (draft.objects.some((item) => item.id === id)) {
          fail(`${prefix}.object.id`, 'DUPLICATE_OBJECT_ID', `组件 ID 重复：${id}`);
        }
        const kind = rawObj.kind === undefined ? draft.modelId : rawObj.kind;
        if (kind !== draft.modelId) {
          fail(`${prefix}.object.kind`, 'KIND_MISMATCH', `新增组件类型必须为 ${draft.modelId}`);
        }
        const position = rawObj.position === undefined
          ? [0, 0, 0]
          : validatePosition(rawObj.position, `${prefix}.object.position`);
        const mergedParams = isPlainObject(rawObj.params)
          ? { ...cloneJson(MODEL_SPECS[draft.modelId].defaults), ...rawObj.params }
          : cloneJson(MODEL_SPECS[draft.modelId].defaults);
        const validatedParams =
          draft.modelId === 'pendulum'
            ? validatePendulumParams(mergedParams, `${prefix}.object.params`)
            : validateMatrixParams(mergedParams, `${prefix}.object.params`);
        draft.objects.push({ id, kind: draft.modelId, position, params: validatedParams });
        break;
      }
      case 'remove-object': {
        findTarget();
        if (draft.objects.length <= 1) {
          fail(`${prefix}.targetId`, 'MIN_OBJECTS_REQUIRED', '场景至少需要保留一个组件');
        }
        draft.objects = draft.objects.filter((item) => item.id !== op.targetId);
        break;
      }
      default:
        fail(`${prefix}.type`, 'UNKNOWN_OPERATION_TYPE', `不支持的操作类型：${op.type}`);
    }
  });

  return validateScene(draft);
}

function validatePlan(plan, currentScene = null) {
  if (!isPlainObject(plan)) {
    fail('plan', 'INVALID_PLAN', 'AI 计划必须是对象');
  }
  const summary = typeof plan.summary === 'string' && plan.summary.trim() ? plan.summary.trim().slice(0, 500) : '';
  const assumptions = Array.isArray(plan.assumptions)
    ? plan.assumptions.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim().slice(0, 300)).slice(0, 10)
    : [];

  if (plan.kind === 'replace') {
    const normalized = normalizeScene(plan.scene);
    return {
      kind: 'replace',
      scene: normalized,
      summary: summary || `已生成 ${MODEL_SPECS[normalized.modelId].label} 场景：${normalized.title}`,
      assumptions
    };
  }

  if (plan.kind === 'patch') {
    if (!currentScene) {
      fail('scene', 'INVALID_SCENE', 'patch 计划需要提供当前场景 scene');
    }
    if (!Array.isArray(plan.operations) || plan.operations.length === 0) {
      fail('operations', 'INVALID_OPERATIONS', 'patch 计划必须包含至少一条修改操作');
    }
    // 预演校验：确保所有操作都能原子通过协议校验
    applyOperations(currentScene, plan.operations);
    return {
      kind: 'patch',
      operations: cloneJson(plan.operations),
      summary: summary || `已规划 ${plan.operations.length} 项配置修改`,
      assumptions
    };
  }

  fail('plan.kind', 'INVALID_PLAN', `不支持的计划类型：${plan.kind}，仅支持 replace 或 patch`);
}

function validateNotes(notes) {
  if (notes === undefined || notes === null) {
    return { question: '', prediction: '', conclusion: '' };
  }
  if (!isPlainObject(notes)) {
    fail('notes', 'INVALID_NOTES', 'notes 必须是对象');
  }
  const out = {};
  for (const key of ['question', 'prediction', 'conclusion']) {
    const raw = notes[key];
    if (raw === undefined || raw === null) {
      out[key] = '';
    } else if (typeof raw !== 'string') {
      fail(`notes.${key}`, 'INVALID_NOTES', `notes.${key} 必须是字符串`);
    } else if (raw.length > MAX_NOTE_LENGTH) {
      fail(`notes.${key}`, 'INVALID_NOTES', `notes.${key} 长度不能超过 ${MAX_NOTE_LENGTH} 字符`);
    } else {
      out[key] = raw;
    }
  }
  return out;
}

function analyzeMatrix2d(matrix) {
  const [[a, b], [c, d]] = matrix;
  const determinant = normalizeZero(a * d - b * c);
  const areaScale = normalizeZero(Math.abs(determinant));
  const maxAbs = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));

  let normalizedDeterminant = 0;
  let isSingular = true;
  let isNearlySingular = false;
  let rank = 0;

  if (maxAbs > 0) {
    const na = a / maxAbs;
    const nb = b / maxAbs;
    const nc = c / maxAbs;
    const nd = d / maxAbs;
    normalizedDeterminant = normalizeZero(na * nd - nb * nc);
    const normalizedAreaScale = Math.abs(normalizedDeterminant);
    isSingular = normalizedAreaScale <= SINGULAR_EPSILON;
    isNearlySingular = !isSingular && normalizedAreaScale < NEAR_SINGULAR_EPSILON;
    rank = isSingular ? 1 : 2;
  }

  return {
    determinant,
    areaScale,
    normalizedDeterminant,
    rank,
    isSingular,
    isNearlySingular,
    singularityStatus: isSingular ? 'singular' : (isNearlySingular ? 'near-singular' : 'invertible')
  };
}

function formatNumberForEvidence(value, digits = 4) {
  if (!isFiniteNumber(value)) return null;
  if (value === 0) return 0;
  if (Math.abs(value) < 1e-4) return normalizeZero(Number(value.toPrecision(6)));
  const factor = 10 ** digits;
  return normalizeZero(Math.round(value * factor) / factor);
}

/**
 * 基于真实场景配置、精确数学模型与运行观测生成可展示证据与诊断摘要。
 */
function buildEvidence(scene, observations = null) {
  const validated = validateScene(scene);
  const obsObjects = observations && Array.isArray(observations.objects) ? observations.objects : [];
  const obsById = new Map(obsObjects.filter((item) => item && item.id).map((item) => [item.id, item]));
  const evidence = [];
  const notes = [];
  let hasSimulationData = false;

  if (validated.modelId === 'pendulum') {
    const g = validated.environment.gravity;
    evidence.push({ label: '重力加速度 g', value: formatNumberForEvidence(g, 4), unit: 'm/s²', source: 'config' });

    for (const obj of validated.objects) {
      const { length, mass, theta0, omega0, damping } = obj.params;
      const theory = 2 * Math.PI * Math.sqrt(length / g);
      const obs = obsById.get(obj.id) || null;
      const measured = obs && isFiniteNumber(obs.measuredPeriod) ? obs.measuredPeriod : null;
      const energy = obs && isFiniteNumber(obs.energy) ? obs.energy : null;

      evidence.push({ label: `${obj.id} 摆长 L`, value: formatNumberForEvidence(length, 4), unit: 'm', source: 'config' });
      evidence.push({ label: `${obj.id} 质量 m`, value: formatNumberForEvidence(mass, 4), unit: 'kg', source: 'config' });
      evidence.push({ label: `${obj.id} 初始角 θ₀`, value: formatNumberForEvidence(radToDeg(theta0), 2), unit: '°', source: 'config' });
      if (damping > 0) {
        evidence.push({ label: `${obj.id} 阻尼系数`, value: formatNumberForEvidence(damping, 4), unit: 's⁻¹', source: 'config' });
      }
      if (omega0 !== 0) {
        evidence.push({ label: `${obj.id} 初始角速度 ω₀`, value: formatNumberForEvidence(omega0, 4), unit: 'rad/s', source: 'config' });
      }
      evidence.push({
        label: `${obj.id} 小角度理论周期 T=2π√(L/g)`,
        value: formatNumberForEvidence(theory, 4),
        unit: 's',
        source: 'small-angle-theory'
      });

      if (measured !== null) {
        hasSimulationData = true;
        evidence.push({
          label: `${obj.id} 实测周期`,
          value: formatNumberForEvidence(measured, 4),
          unit: 's',
          source: 'simulation'
        });
        const relErrPct = ((measured - theory) / theory) * 100;
        evidence.push({
          label: `${obj.id} 实测与小角度理论偏差`,
          value: formatNumberForEvidence(relErrPct, 3),
          unit: '%',
          source: 'simulation'
        });
      }
      if (energy !== null && (observations && observations.hasRun !== false)) {
        evidence.push({
          label: `${obj.id} 机械能`,
          value: formatNumberForEvidence(energy, 5),
          unit: 'J',
          source: hasSimulationData || (observations && observations.time > 0) ? 'simulation' : 'config'
        });
      }
    }

    if (validated.objects.length >= 2) {
      const a = validated.objects[0];
      const b = validated.objects[1];
      const diffs = [];
      if (Math.abs(a.params.length - b.params.length) > 1e-9) diffs.push('摆长 L');
      if (Math.abs(a.params.mass - b.params.mass) > 1e-9) diffs.push('质量 m');
      if (Math.abs(a.params.theta0 - b.params.theta0) > 1e-6) diffs.push('初始角 θ₀');
      if (Math.abs(a.params.damping - b.params.damping) > 1e-9) diffs.push('阻尼系数');
      if (Math.abs(a.params.omega0 - b.params.omega0) > 1e-9) diffs.push('初始角速度 ω₀');

      if (diffs.length > 1) {
        notes.push(`当前 ${a.id} 与 ${b.id} 同时改变了多个变量（${diffs.join('、')}），需注意控制变量。`);
      } else if (diffs.length === 1) {
        notes.push(`当前 ${a.id} 与 ${b.id} 仅在 ${diffs[0]} 上存在差异，满足单一变量对照条件。`);
      }
      if (Math.abs(a.params.length - b.params.length) > 1e-9) {
        const theoryRatio = Math.sqrt(b.params.length / a.params.length);
        evidence.push({
          label: `理论周期比 T(${b.id})/T(${a.id})`,
          value: formatNumberForEvidence(theoryRatio, 4),
          unit: '',
          source: 'small-angle-theory'
        });
      }
    }

    if (!hasSimulationData) {
      notes.push('当前尚未采集到实测周期数据，以下分析基于小角度理论预测 T=2π√(L/g)（小角度、无阻尼理想模型）。');
      evidence.push({
        label: '数据来源说明',
        value: '运行前理论预测（small-angle-theory）',
        unit: '',
        source: 'small-angle-theory'
      });
    }
  } else {
    hasSimulationData = Boolean(observations && (observations.hasRun || obsObjects.length > 0));
    for (const obj of validated.objects) {
      const analysis = analyzeMatrix2d(obj.params.matrix);
      evidence.push({ label: `${obj.id} 变换矩阵 M`, value: JSON.stringify(obj.params.matrix), unit: '', source: 'config' });
      evidence.push({ label: `${obj.id} 行列式 det(M)`, value: formatNumberForEvidence(analysis.determinant, 6), unit: '', source: 'linear-algebra-exact' });
      evidence.push({ label: `${obj.id} 矩阵秩 rank(M)`, value: analysis.rank, unit: '', source: 'linear-algebra-exact' });
      evidence.push({
        label: `${obj.id} 可逆性`,
        value: analysis.isSingular ? '奇异（不可逆）' : (analysis.isNearlySingular ? '可逆（数值接近奇异）' : '可逆'),
        unit: '',
        source: 'linear-algebra-exact'
      });
      obj.params.vectors.forEach((vec, idx) => {
        const ox = normalizeZero(obj.params.matrix[0][0] * vec[0] + obj.params.matrix[0][1] * vec[1]);
        const oy = normalizeZero(obj.params.matrix[1][0] * vec[0] + obj.params.matrix[1][1] * vec[1]);
        evidence.push({
          label: `${obj.id} M·(${vec[0]}, ${vec[1]})`,
          value: `(${formatNumberForEvidence(ox, 6)}, ${formatNumberForEvidence(oy, 6)})`,
          unit: '',
          source: 'linear-algebra-exact'
        });
      });
    }
  }

  return { evidence, notes, hasSimulationData };
}

function sceneSignature(scene) {
  const validated = validateScene(scene);
  return JSON.stringify({
    modelId: validated.modelId,
    modelVersion: validated.modelVersion,
    objects: validated.objects.map((item) => [item.id, item.position, item.params]),
    environment: validated.environment
  });
}

module.exports = {
  SCHEMA_VERSION,
  MODEL_VERSION,
  MAX_OBJECTS,
  MAX_OPERATIONS,
  MAX_DURATION,
  MAX_TITLE_LENGTH,
  UUID_RE,
  MODEL_SPECS,
  SINGULAR_EPSILON,
  NEAR_SINGULAR_EPSILON,
  ContractError,
  degToRad,
  radToDeg,
  cloneJson,
  normalizeZero,
  createDefaultScene,
  validateScene,
  normalizeScene,
  applyOperations,
  validatePlan,
  validateNotes,
  analyzeMatrix2d,
  buildEvidence,
  sceneSignature
};
