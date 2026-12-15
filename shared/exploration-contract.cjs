'use strict';

/**
 * 学无忧 · 自主探究工作区共享协议（5 模型统一版）
 * 支持模型：
 *   - pendulum（单摆 · 大学物理）
 *   - matrix2d（二维矩阵变换 · 线性代数）
 *   - spring-cart（弹簧振子 · 大学物理）
 *   - surface-integral（二元曲面与二重积分 · 高等数学）
 *   - sorting（排序算法可视化 · 数据结构与算法）
 */

const SCHEMA_VERSION = 1;
const MODEL_VERSION = 1;
const SUPPORTED_MODELS = Object.freeze(['pendulum', 'matrix2d', 'spring-cart', 'surface-integral', 'sorting']);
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

const SURFACE_FN_IDS = Object.freeze(['paraboloid', 'saddle', 'gaussian', 'wave']);
const SORTING_ALGORITHMS = Object.freeze(['bubble', 'insertion', 'selection', 'quick']);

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
  },
  'spring-cart': {
    label: '弹簧振子',
    params: {
      mass: { label: '小车质量', unit: 'kg', min: 0.1, max: 10 },
      stiffness: { label: '劲度系数 k', unit: 'N/m', min: 0.5, max: 100 },
      damping: { label: '阻尼系数 c', unit: 'N·s/m', min: 0, max: 5 },
      x0: { label: '初始位移 x₀', unit: 'm', min: -2, max: 2 },
      v0: { label: '初始速度 v₀', unit: 'm/s', min: -10, max: 10 }
    },
    environment: {},
    defaults: { mass: 1, stiffness: 16, damping: 0, x0: 1.2, v0: 0 }
  },
  'surface-integral': {
    label: '曲面与二重积分',
    params: {
      fnId: { label: '曲面函数', unit: '', type: 'enum', options: SURFACE_FN_IDS },
      xMin: { label: 'x 下界', unit: '', min: -3, max: 3 },
      xMax: { label: 'x 上界', unit: '', min: -3, max: 3 },
      yMin: { label: 'y 下界', unit: '', min: -3, max: 3 },
      yMax: { label: 'y 上界', unit: '', min: -3, max: 3 },
      gridN: { label: '网格划分数 N', unit: '格', min: 4, max: 24, integer: true }
    },
    environment: {},
    defaults: { fnId: 'paraboloid', xMin: -2, xMax: 2, yMin: -2, yMax: 2, gridN: 10 }
  },
  sorting: {
    label: '排序算法可视化',
    params: {
      algorithm: { label: '排序算法', unit: '', type: 'enum', options: SORTING_ALGORITHMS },
      values: { label: '待排序数组', unit: '', type: 'number-array', minLength: 3, maxLength: 16, min: -100, max: 100 }
    },
    environment: {},
    defaults: { algorithm: 'bubble', values: [38, 15, 62, 27, 9, 51, 23, 44] }
  }
});

/** 服务端权威检测题库（与 C 角色 lessons.mjs 一一对应，供随堂检测判分与错题/学习币联动） */
const LESSON_QUIZZES = Object.freeze({
  'quiz-pendulum-1': {
    lessonId: 'lesson-pendulum',
    modelId: 'pendulum',
    topic: '大学物理·单摆',
    knowledgePoint: '单摆周期决定因素与机械能',
    question: '保持重力加速度 g 和小初始摆角不变，将单摆摆长从 1 米增加到 4 米，并将摆球质量从 1 千克增加到 2 千克，小角度近似下的单摆周期会如何变化？',
    options: ['变为原来的 2 倍', '变为原来的 4 倍', '变为原来的 2√2 倍', '保持不变'],
    answerIndex: 0,
    answerKey: 'A',
    explanation: '由小角度理论周期公式 T = 2π√(L/g) 可知，周期与 √L 成正比而与摆球质量 m 无关；摆长由 1 m 变为 4 m（4 倍）时，周期变为 √4 = 2 倍。'
  },
  'quiz-matrix2d-1': {
    lessonId: 'lesson-matrix2d',
    modelId: 'matrix2d',
    topic: '线性代数·矩阵变换',
    knowledgePoint: '二维矩阵乘法的几何意义与行列式',
    question: '对向量 v = [1, 0] 应用逆时针旋转 90° 的变换矩阵 [[0, -1], [1, 0]]，并计算该矩阵的行列式，下列哪项结果正确？',
    options: [
      '结果向量为 [0, 1]，行列式为 1（保持面积且不退化）',
      '结果向量为 [0, -1]，行列式为 -1（发生镜像翻转）',
      '结果向量为 [1, 1]，行列式为 0（发生奇异退化）',
      '结果向量为 [-1, 0]，行列式为 1'
    ],
    answerIndex: 0,
    answerKey: 'A',
    explanation: '矩阵乘法 [[0,-1],[1,0]]·[1,0]ᵀ = [0, 1]ᵀ；行列式 det(M) = 0·0 - (-1)·1 = 1 ≠ 0，保持面积与定向且可逆。'
  },
  'quiz-spring-1': {
    lessonId: 'lesson-spring-cart',
    modelId: 'spring-cart',
    topic: '大学物理·简谐振动',
    knowledgePoint: '弹簧振子周期、阻尼比与能量守恒',
    question: '无阻尼理想弹簧振子中，若保持小车质量 m 不变，将弹簧劲度系数 k 增大为原来的 4 倍，其固有振动周期 T₀ = 2π√(m/k) 会如何变化？',
    options: ['变为原来的 1/2', '变为原来的 2 倍', '变为原来的 1/4', '保持不变'],
    answerIndex: 0,
    answerKey: 'A',
    explanation: '固有周期 T₀ = 2π√(m/k) 与 √k 成反比；k 增大为 4 倍时，T₀ 缩短为原来的 1/√4 = 1/2。'
  },
  'quiz-surface-1': {
    lessonId: 'lesson-surface-integral',
    modelId: 'surface-integral',
    topic: '高等数学·二重积分',
    knowledgePoint: '二重积分几何意义与中点黎曼和误差',
    question: '在对称矩形区域 [-2, 2] × [-2, 2] 上对马鞍面 z = (x² - y²) / 3 求二重积分，其精确积分值等于多少？',
    options: ['0', '32/3', '-32/3', '16'],
    answerIndex: 0,
    answerKey: 'A',
    explanation: '在对称区域 [-a,a]×[-a,a] 上，交换 x 与 y 坐标后被积函数变为相反数（奇对称抵消），正负体积严格抵消，故二重积分精确为 0。'
  },
  'quiz-sorting-1': {
    lessonId: 'lesson-sorting',
    modelId: 'sorting',
    topic: '数据结构·排序算法',
    knowledgePoint: '比较排序的时间复杂度与稳定性',
    question: '关于冒泡排序、插入排序、选择排序与快速排序，以下说法哪一项正确？',
    options: [
      '冒泡排序与插入排序是稳定排序，且对几乎有序的数组插入排序比较次数显著减少',
      '选择排序与快速排序在任何情况下都是稳定排序',
      '快速排序在最坏情况下的时间复杂度严格为 O(n)',
      '冒泡排序在数组已经有序时至少需要执行 n² 次交换'
    ],
    answerIndex: 0,
    answerKey: 'A',
    explanation: '冒泡与插入排序只在严格大于时交换相邻元素，因此保持相等元素相对顺序（稳定）；当序列近乎有序时，插入排序内层循环极早终止，接近 O(n)。'
  }
});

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

function degToRad(deg) { return deg * DEG; }
function radToDeg(rad) { return rad * RAD_TO_DEG; }

function assertRange(value, min, max, field, label, unit = '', epsilon = 0) {
  if (!isFiniteNumber(value)) fail(field, 'INVALID_NUMBER', `${label}必须是有限实数`);
  if (value < min - epsilon || value > max + epsilon) {
    const unitSuffix = unit ? ` ${unit}` : '';
    fail(field, 'OUT_OF_RANGE', `${label}超出允许范围 [${min}, ${max}]${unitSuffix}，当前值为 ${value}`);
  }
  return normalizeZero(Math.max(min, Math.min(max, value)));
}

function assertNoUnknownKeys(obj, allowed, prefix, code) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) fail(`${prefix}.${key}`, code, `存在未定义字段：${key}`);
  }
}

function validatePosition(position, field) {
  if (!Array.isArray(position) || position.length !== 3) fail(field, 'INVALID_POSITION', '位置必须是长度为 3 的数组 [x, y, z]');
  return position.map((coord, idx) => assertRange(coord, POSITION_MIN, POSITION_MAX, `${field}[${idx}]`, `位置分量[${idx}]`, 'm'));
}

function validateMatrix(matrix, field) {
  if (!Array.isArray(matrix) || matrix.length !== 2) fail(field, 'INVALID_MATRIX', '变换矩阵必须是 2×2 二维数组');
  return matrix.map((row, r) => {
    if (!Array.isArray(row) || row.length !== 2) fail(`${field}[${r}]`, 'INVALID_MATRIX', `变换矩阵第 ${r + 1} 行必须是长度为 2 的数组`);
    return row.map((val, c) => assertRange(val, MATRIX_MIN, MATRIX_MAX, `${field}[${r}][${c}]`, `矩阵元素[${r}][${c}]`));
  });
}

function validateVectors(vectors, field) {
  if (!Array.isArray(vectors) || vectors.length < 1 || vectors.length > MAX_OBJECTS) {
    fail(field, 'INVALID_VECTORS', `输入向量数量必须在 1 到 ${MAX_OBJECTS} 之间`);
  }
  return vectors.map((vec, i) => {
    if (!Array.isArray(vec) || vec.length !== 2) fail(`${field}[${i}]`, 'INVALID_VECTORS', `第 ${i + 1} 个向量必须是长度为 2 的数组 [x, y]`);
    return vec.map((coord, j) => assertRange(coord, MATRIX_MIN, MATRIX_MAX, `${field}[${i}][${j}]`, `向量[${i}][${j}]`));
  });
}

function validatePendulumParams(params, prefix) {
  if (!isPlainObject(params)) fail(prefix, 'INVALID_PARAMS', '单摆参数必须是对象');
  assertNoUnknownKeys(params, new Set(Object.keys(MODEL_SPECS.pendulum.params)), prefix, 'UNKNOWN_PARAM');
  const out = {};
  for (const key of ['length', 'mass', 'omega0', 'damping']) {
    if (!Object.prototype.hasOwnProperty.call(params, key)) fail(`${prefix}.${key}`, 'MISSING_PARAM', `缺少单摆参数：${key}`);
    const spec = MODEL_SPECS.pendulum.params[key];
    out[key] = assertRange(params[key], spec.min, spec.max, `${prefix}.${key}`, spec.label, spec.unit);
  }
  if (!Object.prototype.hasOwnProperty.call(params, 'theta0')) fail(`${prefix}.theta0`, 'MISSING_PARAM', '缺少单摆参数：theta0');
  const thetaSpec = MODEL_SPECS.pendulum.params.theta0;
  out.theta0 = assertRange(params.theta0, thetaSpec.min, thetaSpec.max, `${prefix}.theta0`, thetaSpec.label, thetaSpec.unit, THETA0_BOUNDARY_EPSILON);
  return out;
}

function validateMatrixParams(params, prefix) {
  if (!isPlainObject(params)) fail(prefix, 'INVALID_PARAMS', '矩阵参数必须是对象');
  assertNoUnknownKeys(params, new Set(['matrix', 'vectors']), prefix, 'UNKNOWN_PARAM');
  if (!Object.prototype.hasOwnProperty.call(params, 'matrix')) fail(`${prefix}.matrix`, 'MISSING_PARAM', '缺少矩阵参数：matrix');
  if (!Object.prototype.hasOwnProperty.call(params, 'vectors')) fail(`${prefix}.vectors`, 'MISSING_PARAM', '缺少矩阵参数：vectors');
  return {
    matrix: validateMatrix(params.matrix, `${prefix}.matrix`),
    vectors: validateVectors(params.vectors, `${prefix}.vectors`)
  };
}

function validateSpringParams(params, prefix) {
  if (!isPlainObject(params)) fail(prefix, 'INVALID_PARAMS', '弹簧参数必须是对象');
  const keys = Object.keys(MODEL_SPECS['spring-cart'].params);
  assertNoUnknownKeys(params, new Set(keys), prefix, 'UNKNOWN_PARAM');
  const out = {};
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(params, key)) fail(`${prefix}.${key}`, 'MISSING_PARAM', `缺少弹簧参数：${key}`);
    const spec = MODEL_SPECS['spring-cart'].params[key];
    out[key] = assertRange(params[key], spec.min, spec.max, `${prefix}.${key}`, spec.label, spec.unit);
  }
  return out;
}

function validateSurfaceParams(params, prefix) {
  if (!isPlainObject(params)) fail(prefix, 'INVALID_PARAMS', '曲面积分参数必须是对象');
  const keys = Object.keys(MODEL_SPECS['surface-integral'].params);
  assertNoUnknownKeys(params, new Set(keys), prefix, 'UNKNOWN_PARAM');
  if (typeof params.fnId !== 'string' || !SURFACE_FN_IDS.includes(params.fnId)) {
    fail(`${prefix}.fnId`, 'INVALID_PARAM', `不支持的曲面函数：${params.fnId}`);
  }
  const xMin = assertRange(params.xMin, -3, 3, `${prefix}.xMin`, 'x 下界');
  const xMax = assertRange(params.xMax, -3, 3, `${prefix}.xMax`, 'x 上界');
  if (xMin >= xMax) fail(`${prefix}.xMax`, 'OUT_OF_RANGE', 'x 上界必须严格大于 x 下界');
  const yMin = assertRange(params.yMin, -3, 3, `${prefix}.yMin`, 'y 下界');
  const yMax = assertRange(params.yMax, -3, 3, `${prefix}.yMax`, 'y 上界');
  if (yMin >= yMax) fail(`${prefix}.yMax`, 'OUT_OF_RANGE', 'y 上界必须严格大于 y 下界');
  const gridN = assertRange(params.gridN, 4, 24, `${prefix}.gridN`, '网格划分数');
  if (!Number.isInteger(gridN)) fail(`${prefix}.gridN`, 'INVALID_NUMBER', '网格划分数 gridN 必须是整数');
  return { fnId: params.fnId, xMin, xMax, yMin, yMax, gridN };
}

function validateSortingParams(params, prefix) {
  if (!isPlainObject(params)) fail(prefix, 'INVALID_PARAMS', '排序参数必须是对象');
  assertNoUnknownKeys(params, new Set(['algorithm', 'values']), prefix, 'UNKNOWN_PARAM');
  if (typeof params.algorithm !== 'string' || !SORTING_ALGORITHMS.includes(params.algorithm)) {
    fail(`${prefix}.algorithm`, 'INVALID_PARAM', `不支持的排序算法：${params.algorithm}`);
  }
  if (!Array.isArray(params.values) || params.values.length < 3 || params.values.length > 16) {
    fail(`${prefix}.values`, 'INVALID_VALUES', '待排序数组长度必须在 3 到 16 之间');
  }
  const values = params.values.map((v, i) => assertRange(v, -100, 100, `${prefix}.values[${i}]`, `数组元素[${i}]`));
  return { algorithm: params.algorithm, values };
}

function validateModelParams(modelId, params, prefix) {
  if (modelId === 'pendulum') return validatePendulumParams(params, prefix);
  if (modelId === 'matrix2d') return validateMatrixParams(params, prefix);
  if (modelId === 'spring-cart') return validateSpringParams(params, prefix);
  if (modelId === 'surface-integral') return validateSurfaceParams(params, prefix);
  if (modelId === 'sorting') return validateSortingParams(params, prefix);
  fail('modelId', 'UNSUPPORTED_MODEL', `不支持的模型：${modelId}`);
}

function createDefaultScene(modelId = 'pendulum', title = '自主探究') {
  if (!SUPPORTED_MODELS.includes(modelId)) {
    fail('modelId', 'UNSUPPORTED_MODEL', `不支持的模型：${modelId}，当前支持 ${SUPPORTED_MODELS.join('、')}`);
  }
  const safeTitle = typeof title === 'string' && title.trim() ? title.trim().slice(0, MAX_TITLE_LENGTH) : '自主探究';
  if (modelId === 'pendulum') {
    return {
      schemaVersion: SCHEMA_VERSION,
      title: safeTitle,
      modelId: 'pendulum',
      modelVersion: MODEL_VERSION,
      objects: [
        { id: 'pendulum-1', kind: 'pendulum', position: [-1, 0, 0], params: { ...MODEL_SPECS.pendulum.defaults, length: 1, theta0: 10 * DEG } },
        { id: 'pendulum-2', kind: 'pendulum', position: [1, 0, 0], params: { ...MODEL_SPECS.pendulum.defaults, length: 2, theta0: 10 * DEG } }
      ],
      environment: { gravity: 9.81 },
      measurement: { duration: 30, sampleHz: 30 }
    };
  }
  if (modelId === 'matrix2d') {
    return {
      schemaVersion: SCHEMA_VERSION,
      title: safeTitle,
      modelId: 'matrix2d',
      modelVersion: MODEL_VERSION,
      objects: [{ id: 'matrix-1', kind: 'matrix2d', position: [0, 0, 0], params: cloneJson(MODEL_SPECS.matrix2d.defaults) }],
      environment: {},
      measurement: { duration: 5, sampleHz: 30 }
    };
  }
  if (modelId === 'spring-cart') {
    return {
      schemaVersion: SCHEMA_VERSION,
      title: safeTitle,
      modelId: 'spring-cart',
      modelVersion: MODEL_VERSION,
      objects: [
        { id: 'spring-1', kind: 'spring-cart', position: [0, 0, -0.8], params: { mass: 1, stiffness: 16, damping: 0, x0: 1.2, v0: 0 } },
        { id: 'spring-2', kind: 'spring-cart', position: [0, 0, 0.8], params: { mass: 1, stiffness: 16, damping: 1.2, x0: 1.2, v0: 0 } }
      ],
      environment: {},
      measurement: { duration: 20, sampleHz: 30 }
    };
  }
  if (modelId === 'surface-integral') {
    return {
      schemaVersion: SCHEMA_VERSION,
      title: safeTitle,
      modelId: 'surface-integral',
      modelVersion: MODEL_VERSION,
      objects: [{ id: 'surface-1', kind: 'surface-integral', position: [0, 0, 0], params: cloneJson(MODEL_SPECS['surface-integral'].defaults) }],
      environment: {},
      measurement: { duration: 5, sampleHz: 30 }
    };
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    title: safeTitle,
    modelId: 'sorting',
    modelVersion: MODEL_VERSION,
    objects: [{ id: 'sort-1', kind: 'sorting', position: [0, 0, 0], params: cloneJson(MODEL_SPECS.sorting.defaults) }],
    environment: {},
    measurement: { duration: 30, sampleHz: 30 }
  };
}

function validateScene(scene) {
  if (!isPlainObject(scene)) fail('scene', 'INVALID_SCENE', '场景描述必须是对象');
  if (scene.schemaVersion !== SCHEMA_VERSION) fail('schemaVersion', 'UNSUPPORTED_SCHEMA', `仅支持 schemaVersion=${SCHEMA_VERSION}`);
  if (typeof scene.title !== 'string') fail('title', 'INVALID_TITLE', '标题必须是字符串');
  const trimmedTitle = scene.title.trim();
  if (trimmedTitle.length < 1 || scene.title.length > MAX_TITLE_LENGTH) {
    fail('title', 'INVALID_TITLE', `标题长度必须在 1 到 ${MAX_TITLE_LENGTH} 字符之间`);
  }
  if (!SUPPORTED_MODELS.includes(scene.modelId)) {
    fail('modelId', 'UNSUPPORTED_MODEL', `不支持的模型：${scene.modelId}，当前支持 ${SUPPORTED_MODELS.join('、')}`);
  }
  if (scene.modelVersion !== MODEL_VERSION) fail('modelVersion', 'UNSUPPORTED_MODEL_VERSION', `当前仅支持 modelVersion=${MODEL_VERSION}`);
  if (!Array.isArray(scene.objects) || scene.objects.length < 1 || scene.objects.length > MAX_OBJECTS) {
    fail('objects', 'INVALID_OBJECTS', `组件数量必须在 1 到 ${MAX_OBJECTS} 之间`);
  }

  const seenIds = new Set();
  const normalizedObjects = scene.objects.map((obj, index) => {
    const prefix = `objects[${index}]`;
    if (!isPlainObject(obj)) fail(prefix, 'INVALID_OBJECT', '组件必须是对象');
    if (typeof obj.id !== 'string' || !obj.id.trim()) fail(`${prefix}.id`, 'INVALID_OBJECT_ID', '组件 ID 必须是非空字符串');
    const id = obj.id.trim();
    if (seenIds.has(id)) fail(`${prefix}.id`, 'DUPLICATE_OBJECT_ID', `组件 ID 重复：${id}`);
    seenIds.add(id);
    if (obj.kind !== scene.modelId) fail(`${prefix}.kind`, 'KIND_MISMATCH', `组件类型必须与场景 modelId（${scene.modelId}）一致`);
    const position = validatePosition(obj.position, `${prefix}.position`);
    const params = validateModelParams(scene.modelId, obj.params, `${prefix}.params`);
    return { id, kind: scene.modelId, position, params };
  });

  if (!isPlainObject(scene.environment)) fail('environment', 'INVALID_ENVIRONMENT', 'environment 必须是对象');
  let environment;
  if (scene.modelId === 'pendulum') {
    assertNoUnknownKeys(scene.environment, new Set(['gravity']), 'environment', 'UNKNOWN_ENVIRONMENT_KEY');
    if (!Object.prototype.hasOwnProperty.call(scene.environment, 'gravity')) fail('environment.gravity', 'MISSING_PARAM', '单摆场景缺少 environment.gravity');
    const gSpec = MODEL_SPECS.pendulum.environment.gravity;
    environment = { gravity: assertRange(scene.environment.gravity, gSpec.min, gSpec.max, 'environment.gravity', gSpec.label, gSpec.unit) };
  } else {
    assertNoUnknownKeys(scene.environment, new Set(), 'environment', 'UNKNOWN_ENVIRONMENT_KEY');
    environment = {};
  }

  if (!isPlainObject(scene.measurement)) fail('measurement', 'INVALID_MEASUREMENT', 'measurement 必须是对象');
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

function normalizeScene(rawScene) {
  if (!isPlainObject(rawScene)) fail('scene', 'INVALID_SCENE', '场景描述必须是对象');
  const modelId = rawScene.modelId;
  if (!SUPPORTED_MODELS.includes(modelId)) {
    fail('modelId', 'UNSUPPORTED_MODEL', `不支持的模型：${modelId}，当前支持 ${SUPPORTED_MODELS.join('、')}`);
  }
  const defaults = MODEL_SPECS[modelId].defaults;
  const defaultDuration = modelId === 'matrix2d' || modelId === 'surface-integral' ? 5 : 30;
  const candidate = {
    schemaVersion: rawScene.schemaVersion === undefined ? SCHEMA_VERSION : rawScene.schemaVersion,
    title: rawScene.title === undefined ? `${MODEL_SPECS[modelId].label}探究` : rawScene.title,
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
    environment: rawScene.environment === undefined ? (modelId === 'pendulum' ? { gravity: 9.81 } : {}) : rawScene.environment,
    measurement:
      rawScene.measurement === undefined
        ? { duration: defaultDuration, sampleHz: 30 }
        : {
            duration: rawScene.measurement.duration === undefined ? defaultDuration : rawScene.measurement.duration,
            sampleHz: rawScene.measurement.sampleHz === undefined ? 30 : rawScene.measurement.sampleHz
          }
  };
  return validateScene(candidate);
}

function nextObjectId(scene) {
  const prefix = scene.modelId;
  let idx = 1;
  while (scene.objects.some((item) => item.id === `${prefix}-${idx}`)) idx += 1;
  return `${prefix}-${idx}`;
}

function applyOperations(scene, operations) {
  const draft = validateScene(scene);
  if (!Array.isArray(operations)) fail('operations', 'INVALID_OPERATIONS', 'operations 必须是数组');
  if (operations.length > MAX_OPERATIONS) fail('operations', 'TOO_MANY_OPERATIONS', `单次最多允许 ${MAX_OPERATIONS} 个操作`);

  operations.forEach((op, index) => {
    const prefix = `operations[${index}]`;
    if (!isPlainObject(op) || typeof op.type !== 'string') fail(prefix, 'INVALID_OPERATION', '每条操作必须是包含 type 的对象');

    const findTarget = () => {
      if (typeof op.targetId !== 'string' || !op.targetId.trim()) fail(`${prefix}.targetId`, 'INVALID_OBJECT_ID', '缺少有效的 targetId');
      const target = draft.objects.find((item) => item.id === op.targetId);
      if (!target) fail(`${prefix}.targetId`, 'TARGET_NOT_FOUND', `找不到组件：${op.targetId}`);
      return target;
    };

    switch (op.type) {
      case 'set-param': {
        const target = findTarget();
        const spec = MODEL_SPECS[draft.modelId].params[op.name];
        if (!spec) fail(`${prefix}.name`, 'UNKNOWN_PARAM', `模型 ${draft.modelId} 未定义参数：${op.name}`);
        if (spec.type === 'matrix') {
          target.params.matrix = validateMatrix(op.value, `${prefix}.value`);
        } else if (spec.type === 'vectors') {
          target.params.vectors = validateVectors(op.value, `${prefix}.value`);
        } else if (spec.type === 'enum') {
          if (typeof op.value !== 'string' || !spec.options.includes(op.value)) {
            fail(`${prefix}.value`, 'INVALID_PARAM', `${spec.label}仅支持 ${spec.options.join('、')}`);
          }
          target.params[op.name] = op.value;
        } else if (spec.type === 'number-array') {
          if (!Array.isArray(op.value) || op.value.length < spec.minLength || op.value.length > spec.maxLength) {
            fail(`${prefix}.value`, 'INVALID_VALUES', `${spec.label}长度应在 ${spec.minLength}–${spec.maxLength} 之间`);
          }
          target.params[op.name] = op.value.map((v, i) => assertRange(v, spec.min, spec.max, `${prefix}.value[${i}]`, `数组元素[${i}]`));
        } else {
          const eps = op.name === 'theta0' ? THETA0_BOUNDARY_EPSILON : 0;
          const val = assertRange(op.value, spec.min, spec.max, `${prefix}.value`, spec.label, spec.unit, eps);
          if (spec.integer && !Number.isInteger(val)) fail(`${prefix}.value`, 'INVALID_NUMBER', `${spec.label}必须是整数`);
          target.params[op.name] = val;
        }
        break;
      }
      case 'set-environment': {
        const spec = MODEL_SPECS[draft.modelId].environment[op.name];
        if (!spec) fail(`${prefix}.name`, 'UNKNOWN_ENVIRONMENT_KEY', `模型 ${draft.modelId} 未定义环境参数：${op.name}`);
        draft.environment[op.name] = assertRange(op.value, spec.min, spec.max, `${prefix}.value`, spec.label, spec.unit);
        break;
      }
      case 'set-position': {
        const target = findTarget();
        target.position = validatePosition(op.position, `${prefix}.position`);
        break;
      }
      case 'add-object': {
        if (draft.objects.length >= MAX_OBJECTS) fail(prefix, 'MAX_OBJECTS_EXCEEDED', `组件数量已达上限 ${MAX_OBJECTS}`);
        if (!isPlainObject(op.object)) fail(`${prefix}.object`, 'INVALID_OBJECT', 'add-object 需要有效的 object 对象');
        const rawObj = op.object;
        const id = typeof rawObj.id === 'string' && rawObj.id.trim() ? rawObj.id.trim() : nextObjectId(draft);
        if (draft.objects.some((item) => item.id === id)) fail(`${prefix}.object.id`, 'DUPLICATE_OBJECT_ID', `组件 ID 重复：${id}`);
        const kind = rawObj.kind === undefined ? draft.modelId : rawObj.kind;
        if (kind !== draft.modelId) fail(`${prefix}.object.kind`, 'KIND_MISMATCH', `新增组件类型必须为 ${draft.modelId}`);
        const position = rawObj.position === undefined ? [0, 0, 0] : validatePosition(rawObj.position, `${prefix}.object.position`);
        const mergedParams = isPlainObject(rawObj.params)
          ? { ...cloneJson(MODEL_SPECS[draft.modelId].defaults), ...rawObj.params }
          : cloneJson(MODEL_SPECS[draft.modelId].defaults);
        const validatedParams = validateModelParams(draft.modelId, mergedParams, `${prefix}.object.params`);
        draft.objects.push({ id, kind: draft.modelId, position, params: validatedParams });
        break;
      }
      case 'remove-object': {
        findTarget();
        if (draft.objects.length <= 1) fail(`${prefix}.targetId`, 'MIN_OBJECTS_REQUIRED', '场景至少需要保留一个组件');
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
  if (!isPlainObject(plan)) fail('plan', 'INVALID_PLAN', 'AI 计划必须是对象');
  const summary = typeof plan.summary === 'string' && plan.summary.trim() ? plan.summary.trim().slice(0, 500) : '';
  const assumptions = Array.isArray(plan.assumptions)
    ? plan.assumptions.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim().slice(0, 300)).slice(0, 10)
    : [];

  if (plan.kind === 'replace') {
    const normalized = normalizeScene(plan.scene);
    return { kind: 'replace', scene: normalized, summary: summary || `已生成 ${MODEL_SPECS[normalized.modelId].label} 场景：${normalized.title}`, assumptions };
  }
  if (plan.kind === 'patch') {
    if (!currentScene) fail('scene', 'INVALID_SCENE', 'patch 计划需要提供当前场景 scene');
    if (!Array.isArray(plan.operations) || plan.operations.length === 0) fail('operations', 'INVALID_OPERATIONS', 'patch 计划必须包含至少一条修改操作');
    applyOperations(currentScene, plan.operations);
    return { kind: 'patch', operations: cloneJson(plan.operations), summary: summary || `已规划 ${plan.operations.length} 项配置修改`, assumptions };
  }
  fail('plan.kind', 'INVALID_PLAN', `不支持的计划类型：${plan.kind}，仅支持 replace 或 patch`);
}

function validateNotes(notes) {
  if (notes === undefined || notes === null) return { question: '', prediction: '', conclusion: '' };
  if (!isPlainObject(notes)) fail('notes', 'INVALID_NOTES', 'notes 必须是对象');
  const out = {};
  for (const key of ['question', 'prediction', 'conclusion']) {
    const raw = notes[key];
    if (raw === undefined || raw === null) out[key] = '';
    else if (typeof raw !== 'string') fail(`notes.${key}`, 'INVALID_NOTES', `notes.${key} 必须是字符串`);
    else if (raw.length > MAX_NOTE_LENGTH) fail(`notes.${key}`, 'INVALID_NOTES', `notes.${key} 长度不能超过 ${MAX_NOTE_LENGTH} 字符`);
    else out[key] = raw;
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
    const na = a / maxAbs, nb = b / maxAbs, nc = c / maxAbs, nd = d / maxAbs;
    normalizedDeterminant = normalizeZero(na * nd - nb * nc);
    const normalizedAreaScale = Math.abs(normalizedDeterminant);
    isSingular = normalizedAreaScale <= SINGULAR_EPSILON;
    isNearlySingular = !isSingular && normalizedAreaScale < NEAR_SINGULAR_EPSILON;
    rank = isSingular ? 1 : 2;
  }

  return {
    determinant, areaScale, normalizedDeterminant, rank, isSingular, isNearlySingular,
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
 * 基于真实场景配置、精确数学模型、当前观测与可选上一轮对照（previousRun）生成证据。
 */
function buildEvidence(scene, observations = null, previousRun = null) {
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
      if (damping > 0) evidence.push({ label: `${obj.id} 阻尼系数`, value: formatNumberForEvidence(damping, 4), unit: 's⁻¹', source: 'config' });
      if (omega0 !== 0) evidence.push({ label: `${obj.id} 初始角速度 ω₀`, value: formatNumberForEvidence(omega0, 4), unit: 'rad/s', source: 'config' });
      evidence.push({ label: `${obj.id} 小角度理论周期 T=2π√(L/g)`, value: formatNumberForEvidence(theory, 4), unit: 's', source: 'small-angle-theory' });

      if (measured !== null) {
        hasSimulationData = true;
        evidence.push({ label: `${obj.id} 实测周期`, value: formatNumberForEvidence(measured, 4), unit: 's', source: 'simulation' });
        evidence.push({ label: `${obj.id} 实测与小角度理论偏差`, value: formatNumberForEvidence(((measured - theory) / theory) * 100, 3), unit: '%', source: 'simulation' });
      }
      if (energy !== null && (observations && observations.hasRun !== false)) {
        evidence.push({ label: `${obj.id} 机械能`, value: formatNumberForEvidence(energy, 5), unit: 'J', source: hasSimulationData || (observations && observations.time > 0) ? 'simulation' : 'config' });
      }
    }

    if (validated.objects.length >= 2) {
      const a = validated.objects[0], b = validated.objects[1], diffs = [];
      if (Math.abs(a.params.length - b.params.length) > 1e-9) diffs.push('摆长 L');
      if (Math.abs(a.params.mass - b.params.mass) > 1e-9) diffs.push('质量 m');
      if (Math.abs(a.params.theta0 - b.params.theta0) > 1e-6) diffs.push('初始角 θ₀');
      if (Math.abs(a.params.damping - b.params.damping) > 1e-9) diffs.push('阻尼系数');
      if (Math.abs(a.params.omega0 - b.params.omega0) > 1e-9) diffs.push('初始角速度 ω₀');
      if (diffs.length > 1) notes.push(`当前 ${a.id} 与 ${b.id} 同时改变了多个变量（${diffs.join('、')}），需注意控制变量。`);
      else if (diffs.length === 1) notes.push(`当前 ${a.id} 与 ${b.id} 仅在 ${diffs[0]} 上存在差异，满足单一变量对照条件。`);
      if (Math.abs(a.params.length - b.params.length) > 1e-9) {
        evidence.push({ label: `理论周期比 T(${b.id})/T(${a.id})`, value: formatNumberForEvidence(Math.sqrt(b.params.length / a.params.length), 4), unit: '', source: 'small-angle-theory' });
      }
    }

    if (!hasSimulationData) {
      notes.push('当前尚未采集到实测周期数据，以下分析基于小角度理论预测 T=2π√(L/g)。');
      evidence.push({ label: '数据来源说明', value: '运行前理论预测（small-angle-theory）', unit: '', source: 'small-angle-theory' });
    }
  } else if (validated.modelId === 'matrix2d') {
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
      obj.params.vectors.forEach((vec) => {
        const ox = normalizeZero(obj.params.matrix[0][0] * vec[0] + obj.params.matrix[0][1] * vec[1]);
        const oy = normalizeZero(obj.params.matrix[1][0] * vec[0] + obj.params.matrix[1][1] * vec[1]);
        evidence.push({ label: `${obj.id} M·(${vec[0]}, ${vec[1]})`, value: `(${formatNumberForEvidence(ox, 6)}, ${formatNumberForEvidence(oy, 6)})`, unit: '', source: 'linear-algebra-exact' });
      });
    }
  } else if (validated.modelId === 'spring-cart') {
    for (const obj of validated.objects) {
      const { mass, stiffness, damping, x0 } = obj.params;
      const theory = 2 * Math.PI * Math.sqrt(mass / stiffness);
      const zeta = damping / (2 * Math.sqrt(stiffness * mass));
      const obs = obsById.get(obj.id) || null;
      const measured = obs && isFiniteNumber(obs.measuredPeriod) ? obs.measuredPeriod : null;
      evidence.push({ label: `${obj.id} 质量 m / 劲度系数 k`, value: `${mass} kg / ${stiffness} N/m`, unit: '', source: 'config' });
      evidence.push({ label: `${obj.id} 阻尼比 ζ`, value: formatNumberForEvidence(zeta, 4), unit: '', source: 'harmonic-theory' });
      evidence.push({ label: `${obj.id} 理论固有周期 T₀=2π√(m/k)`, value: formatNumberForEvidence(theory, 4), unit: 's', source: 'harmonic-theory' });
      if (measured !== null) {
        hasSimulationData = true;
        evidence.push({ label: `${obj.id} 实测周期`, value: formatNumberForEvidence(measured, 4), unit: 's', source: 'simulation' });
      }
      if (obs && isFiniteNumber(obs.energy)) {
        evidence.push({ label: `${obj.id} 机械能`, value: formatNumberForEvidence(obs.energy, 4), unit: 'J', source: 'simulation' });
      } else {
        evidence.push({ label: `${obj.id} 初始弹性势能`, value: formatNumberForEvidence(0.5 * stiffness * x0 * x0, 4), unit: 'J', source: 'config' });
      }
    }
  } else if (validated.modelId === 'surface-integral') {
    for (const obj of validated.objects) {
      const obs = obsById.get(obj.id) || null;
      evidence.push({ label: `${obj.id} 曲面函数与区域`, value: `${obj.params.fnId} on [${obj.params.xMin},${obj.params.xMax}]×[${obj.params.yMin},${obj.params.yMax}] (${obj.params.gridN}×${obj.params.gridN})`, unit: '', source: 'config' });
      if (obs && isFiniteNumber(obs.riemannSum)) {
        hasSimulationData = true;
        evidence.push({ label: `${obj.id} 中点黎曼和`, value: formatNumberForEvidence(obs.riemannSum, 5), unit: '', source: 'simulation' });
      }
      if (obs && isFiniteNumber(obs.referenceIntegral)) {
        evidence.push({ label: `${obj.id} 解析/参考积分值`, value: formatNumberForEvidence(obs.referenceIntegral, 5), unit: '', source: 'analytic-exact' });
      }
      if (obs && isFiniteNumber(obs.absError)) {
        evidence.push({ label: `${obj.id} 绝对误差`, value: formatNumberForEvidence(obs.absError, 5), unit: '', source: 'simulation' });
      }
    }
  } else if (validated.modelId === 'sorting') {
    for (const obj of validated.objects) {
      const obs = obsById.get(obj.id) || null;
      evidence.push({ label: `${obj.id} 排序算法`, value: obj.params.algorithm, unit: '', source: 'config' });
      evidence.push({ label: `${obj.id} 初始数组`, value: JSON.stringify(obj.params.values), unit: '', source: 'config' });
      if (obs && isFiniteNumber(obs.comparisons)) {
        hasSimulationData = true;
        evidence.push({ label: `${obj.id} 当前比较/交换次数`, value: `${obs.comparisons} 次比较 / ${obs.swaps || 0} 次交换`, unit: '', source: 'simulation' });
      }
    }
  }

  // 双轮实验对照分析（Phase 1 增强：同时分析 previousRun 与本轮配置及实测变化）
  if (isPlainObject(previousRun) && isPlainObject(previousRun.config) && previousRun.config.modelId === validated.modelId) {
    try {
      const prevScene = validateScene(previousRun.config);
      const changes = [];
      if (validated.modelId === 'pendulum' && Math.abs(prevScene.environment.gravity - validated.environment.gravity) > 1e-6) {
        changes.push(`重力 g：${prevScene.environment.gravity} → ${validated.environment.gravity} m/s²`);
      }
      for (const curObj of validated.objects) {
        const prevObj = prevScene.objects.find((o) => o.id === curObj.id);
        if (!prevObj) { changes.push(`新增组件 ${curObj.id}`); continue; }
        for (const key of Object.keys(curObj.params)) {
          if (JSON.stringify(prevObj.params[key]) !== JSON.stringify(curObj.params[key])) {
            changes.push(`${curObj.id}.${key}：${JSON.stringify(prevObj.params[key])} → ${JSON.stringify(curObj.params[key])}`);
          }
        }
      }
      if (changes.length) {
        notes.push(`两轮对照变更项：${changes.join('；')}。`);
        evidence.push({ label: '两轮对照参数变化', value: changes.join('；'), unit: '', source: 'comparison' });
      }
      const prevObsList = previousRun.observations && Array.isArray(previousRun.observations.objects) ? previousRun.observations.objects : [];
      for (const prevObs of prevObsList) {
        const curObs = obsById.get(prevObs.id);
        if (curObs && isFiniteNumber(prevObs.measuredPeriod) && isFiniteNumber(curObs.measuredPeriod)) {
          const delta = curObs.measuredPeriod - prevObs.measuredPeriod;
          evidence.push({
            label: `${prevObs.id} 两轮实测周期对比`,
            value: `${formatNumberForEvidence(prevObs.measuredPeriod, 3)} s → ${formatNumberForEvidence(curObs.measuredPeriod, 3)} s (${delta >= 0 ? '+' : ''}${formatNumberForEvidence(delta, 3)} s)`,
            unit: '',
            source: 'comparison'
          });
        }
      }
    } catch { /* 忽略无效上一轮配置 */ }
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
  SUPPORTED_MODELS,
  SURFACE_FN_IDS,
  SORTING_ALGORITHMS,
  MAX_OBJECTS,
  MAX_OPERATIONS,
  MAX_DURATION,
  MAX_TITLE_LENGTH,
  UUID_RE,
  MODEL_SPECS,
  LESSON_QUIZZES,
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
