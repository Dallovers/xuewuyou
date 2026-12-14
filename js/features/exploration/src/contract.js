/*
 * 学无忧 · 自主探究工作区 —— 公共场景协议前端实现（5 模型统一版）
 * 与 shared/exploration-contract.cjs 及 models/contract-guard.mjs 严格保持一致。
 */

export const SCHEMA_VERSION = 1;
export const MAX_OPERATIONS = 16;
export const MAX_OBJECTS = 4;
export const MAX_HISTORY = 30;
export const SNAPSHOT_INTERVAL = 0.1;
export const SUPPORTED_MODELS = Object.freeze(['pendulum', 'matrix2d', 'spring-cart', 'surface-integral', 'sorting']);
export const SURFACE_FN_IDS = Object.freeze(['paraboloid', 'saddle', 'gaussian', 'wave']);
export const SORTING_ALGORITHMS = Object.freeze(['bubble', 'insertion', 'selection', 'quick']);

export const DEG = Math.PI / 180;
export function degToRad(deg) { return deg * DEG; }
export function radToDeg(rad) { return rad / DEG; }

export const MODEL_SPECS = {
  pendulum: {
    label: '单摆',
    params: {
      length: { label: '摆长', unit: 'm', min: 0.1, max: 3, step: 0.01, inputStep: 0.01 },
      mass: { label: '质量', unit: 'kg', min: 0.1, max: 5, step: 0.01, inputStep: 0.1 },
      theta0: { label: '初始角', unit: 'rad', min: -Math.PI / 3, max: Math.PI / 3, step: 0.001, inputStep: 0.1, display: 'deg' },
      omega0: { label: '初始角速度', unit: 'rad/s', min: -10, max: 10, step: 0.01, inputStep: 0.1 },
      damping: { label: '阻尼系数', unit: 's⁻¹', min: 0, max: 1, step: 0.001, inputStep: 0.01 }
    },
    environment: {
      gravity: { label: '重力加速度', unit: 'm/s²', min: 0.5, max: 20, step: 0.01, inputStep: 0.01 }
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
      mass: { label: '小车质量', unit: 'kg', min: 0.1, max: 10, step: 0.1, inputStep: 0.1 },
      stiffness: { label: '劲度系数 k', unit: 'N/m', min: 0.5, max: 100, step: 0.5, inputStep: 0.5 },
      damping: { label: '阻尼系数 c', unit: 'N·s/m', min: 0, max: 5, step: 0.05, inputStep: 0.05 },
      x0: { label: '初始位移 x₀', unit: 'm', min: -2, max: 2, step: 0.05, inputStep: 0.05 },
      v0: { label: '初始速度 v₀', unit: 'm/s', min: -10, max: 10, step: 0.1, inputStep: 0.1 }
    },
    environment: {},
    defaults: { mass: 1, stiffness: 16, damping: 0, x0: 1.2, v0: 0 }
  },
  'surface-integral': {
    label: '曲面与二重积分',
    params: {
      fnId: {
        label: '曲面函数',
        unit: '',
        type: 'enum',
        options: [
          { value: 'paraboloid', label: '抛物面 z=(x²+y²)/3' },
          { value: 'saddle', label: '马鞍面 z=(x²-y²)/3' },
          { value: 'gaussian', label: '二维高斯 2·exp(-(x²+y²)/2)' },
          { value: 'wave', label: '三角波 sin(x)cos(y)+1.2' }
        ]
      },
      xMin: { label: 'x 下界', unit: '', min: -3, max: 3, step: 0.25, inputStep: 0.25 },
      xMax: { label: 'x 上界', unit: '', min: -3, max: 3, step: 0.25, inputStep: 0.25 },
      yMin: { label: 'y 下界', unit: '', min: -3, max: 3, step: 0.25, inputStep: 0.25 },
      yMax: { label: 'y 上界', unit: '', min: -3, max: 3, step: 0.25, inputStep: 0.25 },
      gridN: { label: '网格划分数 N', unit: '格', min: 4, max: 24, step: 1, inputStep: 1, integer: true }
    },
    environment: {},
    defaults: { fnId: 'paraboloid', xMin: -2, xMax: 2, yMin: -2, yMax: 2, gridN: 10 }
  },
  sorting: {
    label: '排序算法',
    params: {
      algorithm: {
        label: '排序算法',
        unit: '',
        type: 'enum',
        options: [
          { value: 'bubble', label: '冒泡排序 (Bubble)' },
          { value: 'insertion', label: '插入排序 (Insertion)' },
          { value: 'selection', label: '选择排序 (Selection)' },
          { value: 'quick', label: '快速排序 (Quick)' }
        ]
      },
      values: { label: '待排序数组（3–16 个）', unit: '', type: 'number-array', minLength: 3, maxLength: 16, min: -100, max: 100 }
    },
    environment: {},
    defaults: { algorithm: 'bubble', values: [38, 15, 62, 27, 9, 51, 23, 44] }
  }
};

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const inRange = (value, min, max, eps = 0) => isFiniteNumber(value) && value >= min - eps && value <= max + eps;
const within5 = (value) => inRange(value, -5, 5);

function assert(condition, field, message) {
  if (!condition) {
    const error = new Error(message);
    error.field = field;
    throw error;
  }
}

export function createDefaultScene(modelId = 'pendulum', title = '自主探究') {
  if (!SUPPORTED_MODELS.includes(modelId)) {
    throw Object.assign(new Error(`不支持的模型：${modelId}`), { field: 'modelId' });
  }
  const spec = MODEL_SPECS[modelId];
  if (modelId === 'pendulum') {
    return {
      schemaVersion: SCHEMA_VERSION,
      title,
      modelId,
      modelVersion: 1,
      objects: [
        { id: 'pendulum-1', kind: 'pendulum', position: [-1, 0, 0], params: { ...spec.defaults, length: 1, theta0: 10 * DEG } },
        { id: 'pendulum-2', kind: 'pendulum', position: [1, 0, 0], params: { ...spec.defaults, length: 2, theta0: 10 * DEG } }
      ],
      environment: { gravity: 9.81 },
      measurement: { duration: 30, sampleHz: 30 }
    };
  }
  if (modelId === 'matrix2d') {
    return {
      schemaVersion: SCHEMA_VERSION,
      title,
      modelId,
      modelVersion: 1,
      objects: [{ id: 'matrix-1', kind: 'matrix2d', position: [0, 0, 0], params: cloneScene(spec.defaults) }],
      environment: {},
      measurement: { duration: 5, sampleHz: 30 }
    };
  }
  if (modelId === 'spring-cart') {
    return {
      schemaVersion: SCHEMA_VERSION,
      title,
      modelId,
      modelVersion: 1,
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
      title,
      modelId,
      modelVersion: 1,
      objects: [{ id: 'surface-1', kind: 'surface-integral', position: [0, 0, 0], params: cloneScene(spec.defaults) }],
      environment: {},
      measurement: { duration: 5, sampleHz: 30 }
    };
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    title,
    modelId: 'sorting',
    modelVersion: 1,
    objects: [{ id: 'sort-1', kind: 'sorting', position: [0, 0, 0], params: cloneScene(spec.defaults) }],
    environment: {},
    measurement: { duration: 30, sampleHz: 30 }
  };
}

export function cloneScene(scene) {
  return JSON.parse(JSON.stringify(scene));
}

function validateVector(value, field) {
  assert(Array.isArray(value) && value.length === 2 && value.every(within5), field, `${field} 必须是两个 -5 到 5 之间的有限数`);
}

export function validateScene(scene) {
  assert(scene && typeof scene === 'object', 'scene', '场景必须是对象');
  assert(scene.schemaVersion === SCHEMA_VERSION, 'schemaVersion', `协议版本应为 ${SCHEMA_VERSION}`);
  assert(typeof scene.title === 'string' && scene.title.trim().length >= 1 && scene.title.length <= 80, 'title', '标题长度应为 1–80 字符');
  assert(SUPPORTED_MODELS.includes(scene.modelId), 'modelId', `模型只能是 ${SUPPORTED_MODELS.join(' / ')}`);
  assert(scene.modelVersion === 1, 'modelVersion', '当前仅支持模型版本 1');
  assert(Array.isArray(scene.objects) && scene.objects.length >= 1 && scene.objects.length <= MAX_OBJECTS, 'objects', `组件数量应为 1–${MAX_OBJECTS}`);

  const ids = new Set();
  const spec = MODEL_SPECS[scene.modelId];
  scene.objects.forEach((object, index) => {
    const prefix = `objects[${index}]`;
    assert(object && typeof object === 'object', prefix, '组件必须是对象');
    assert(typeof object.id === 'string' && object.id.trim().length > 0, `${prefix}.id`, '组件 ID 不能为空');
    assert(!ids.has(object.id), `${prefix}.id`, `组件 ID 重复：${object.id}`);
    ids.add(object.id);
    assert(object.kind === scene.modelId, `${prefix}.kind`, `组件类型必须与模型一致：${scene.modelId}`);
    assert(Array.isArray(object.position) && object.position.length === 3 && object.position.every(within5), `${prefix}.position`, '位置为三维数组，各分量 -5 到 5');
    assert(object.params && typeof object.params === 'object', `${prefix}.params`, '缺少参数对象');

    if (scene.modelId === 'pendulum' || scene.modelId === 'spring-cart') {
      Object.entries(spec.params).forEach(([name, def]) => {
        const eps = name === 'theta0' ? 1e-9 : 0;
        assert(inRange(object.params[name], def.min, def.max, eps), `${prefix}.params.${name}`, `${def.label} 应在 ${def.min}–${def.max} ${def.unit} 之间`);
      });
    } else if (scene.modelId === 'matrix2d') {
      const matrix = object.params.matrix;
      assert(Array.isArray(matrix) && matrix.length === 2 && matrix.every(row => Array.isArray(row) && row.length === 2 && row.every(within5)), `${prefix}.params.matrix`, '矩阵为 2×2 数组，元素 -5 到 5');
      const vectors = object.params.vectors;
      assert(Array.isArray(vectors) && vectors.length >= 1 && vectors.length <= 4, `${prefix}.params.vectors`, '输入向量为 1–4 个');
      vectors.forEach((vector, i) => validateVector(vector, `${prefix}.params.vectors[${i}]`));
    } else if (scene.modelId === 'surface-integral') {
      assert(SURFACE_FN_IDS.includes(object.params.fnId), `${prefix}.params.fnId`, '不支持的曲面函数');
      assert(inRange(object.params.xMin, -3, 3) && inRange(object.params.xMax, -3, 3) && object.params.xMin < object.params.xMax, `${prefix}.params.xMax`, 'x 范围非法（需 -3 ≤ xMin < xMax ≤ 3）');
      assert(inRange(object.params.yMin, -3, 3) && inRange(object.params.yMax, -3, 3) && object.params.yMin < object.params.yMax, `${prefix}.params.yMax`, 'y 范围非法（需 -3 ≤ yMin < yMax ≤ 3）');
      assert(Number.isInteger(object.params.gridN) && inRange(object.params.gridN, 4, 24), `${prefix}.params.gridN`, '网格划分数应为 4–24 的整数');
    } else if (scene.modelId === 'sorting') {
      assert(SORTING_ALGORITHMS.includes(object.params.algorithm), `${prefix}.params.algorithm`, '不支持的排序算法');
      const vals = object.params.values;
      assert(Array.isArray(vals) && vals.length >= 3 && vals.length <= 16 && vals.every(v => inRange(v, -100, 100)), `${prefix}.params.values`, '待排序列为 3–16 个 [-100, 100] 有限数');
    }
  });

  if (scene.modelId === 'pendulum') {
    const gravity = scene.environment && scene.environment.gravity;
    assert(inRange(gravity, 0.5, 20), 'environment.gravity', '重力应在 0.5–20 m/s² 之间');
  } else {
    assert(scene.environment && typeof scene.environment === 'object', 'environment', '当前模型 environment 应为空对象');
  }
  assert(scene.measurement && inRange(scene.measurement.duration, 1, MAX_HISTORY), 'measurement.duration', `采样时长应为 1–${MAX_HISTORY} 秒`);
  assert(scene.measurement && inRange(scene.measurement.sampleHz, 1, 120), 'measurement.sampleHz', '采样频率应为 1–120 Hz');
  return true;
}

function nextObjectId(scene) {
  const prefix = scene.modelId;
  let index = 1;
  while (scene.objects.some(item => item.id === `${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

export function applyOperations(scene, operations) {
  assert(Array.isArray(operations), 'operations', '操作列表必须是数组');
  assert(operations.length <= MAX_OPERATIONS, 'operations', `一次最多 ${MAX_OPERATIONS} 个操作`);
  const draft = cloneScene(scene);

  operations.forEach((operation, index) => {
    const prefix = `operations[${index}]`;
    assert(operation && typeof operation === 'object' && typeof operation.type === 'string', prefix, '操作必须是含 type 的对象');
    const findTarget = () => {
      const target = draft.objects.find(item => item.id === operation.targetId);
      assert(target, `${prefix}.targetId`, `找不到组件：${operation.targetId}`);
      return target;
    };

    switch (operation.type) {
      case 'set-param': {
        const target = findTarget();
        const spec = MODEL_SPECS[draft.modelId].params[operation.name];
        assert(spec, `${prefix}.name`, `未定义的参数：${operation.name}`);
        if (spec.type === 'matrix') {
          const m = operation.value;
          assert(Array.isArray(m) && m.length === 2 && m.every(row => Array.isArray(row) && row.length === 2 && row.every(within5)), `${prefix}.value`, '矩阵必须是 2×2 且元素 -5 到 5');
        } else if (spec.type === 'vectors') {
          const vectors = operation.value;
          assert(Array.isArray(vectors) && vectors.length >= 1 && vectors.length <= 4, `${prefix}.value`, '向量数量为 1–4');
          vectors.forEach((vector, i) => validateVector(vector, `${prefix}.value[${i}]`));
        } else if (spec.type === 'enum') {
          const allowed = spec.options.map(o => typeof o === 'string' ? o : o.value);
          assert(allowed.includes(operation.value), `${prefix}.value`, `${spec.label} 仅支持 ${allowed.join('、')}`);
        } else if (spec.type === 'number-array') {
          const arr = operation.value;
          assert(Array.isArray(arr) && arr.length >= spec.minLength && arr.length <= spec.maxLength && arr.every(v => inRange(v, spec.min, spec.max)), `${prefix}.value`, `${spec.label} 应为 ${spec.minLength}–${spec.maxLength} 个有限数`);
        } else {
          const eps = operation.name === 'theta0' ? 1e-9 : 0;
          assert(inRange(operation.value, spec.min, spec.max, eps), `${prefix}.value`, `${spec.label} 应在 ${spec.min}–${spec.max} ${spec.unit} 之间`);
          if (spec.integer) assert(Number.isInteger(operation.value), `${prefix}.value`, `${spec.label} 必须是整数`);
        }
        target.params[operation.name] = JSON.parse(JSON.stringify(operation.value));
        break;
      }
      case 'set-environment': {
        const spec = MODEL_SPECS[draft.modelId].environment[operation.name];
        assert(spec, `${prefix}.name`, `未定义的环境参数：${operation.name}`);
        assert(inRange(operation.value, spec.min, spec.max), `${prefix}.value`, `${spec.label} 应在 ${spec.min}–${spec.max} ${spec.unit} 之间`);
        draft.environment[operation.name] = operation.value;
        break;
      }
      case 'set-position': {
        const target = findTarget();
        const position = operation.position;
        assert(Array.isArray(position) && position.length === 3 && position.every(within5), `${prefix}.position`, '位置为三维数组，各分量 -5 到 5');
        target.position = position.slice();
        break;
      }
      case 'add-object': {
        const object = operation.object;
        assert(object && typeof object === 'object', `${prefix}.object`, '新增组件数据无效');
        const base = createDefaultScene(draft.modelId).objects[0];
        const merged = {
          id: typeof object.id === 'string' && object.id && !draft.objects.some(item => item.id === object.id) ? object.id : nextObjectId(draft),
          kind: draft.modelId,
          position: Array.isArray(object.position) && object.position.length === 3 ? object.position.slice() : [0, 0, 0],
          params: { ...base.params, ...(object.params || {}) }
        };
        draft.objects.push(merged);
        break;
      }
      case 'remove-object': {
        findTarget();
        assert(draft.objects.length > 1, `${prefix}.targetId`, '至少保留一个组件');
        draft.objects = draft.objects.filter(item => item.id !== operation.targetId);
        break;
      }
      default:
        throw Object.assign(new Error(`未知操作类型：${operation.type}`), { field: `${prefix}.type` });
    }
  });

  validateScene(draft);
  return draft;
}

export function isRuntimeChange(operations) {
  return operations.some(op => ['set-param', 'set-environment', 'set-position', 'add-object', 'remove-object'].includes(op.type));
}

export function sceneSignature(scene) {
  return JSON.stringify({
    modelId: scene.modelId,
    modelVersion: scene.modelVersion,
    objects: scene.objects.map(item => [item.id, item.position, item.params]),
    environment: scene.environment
  });
}

export function makeId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}
