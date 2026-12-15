/**
 * 排序算法逐步可视化计算模型（数据结构与算法）。
 * 支持冒泡（bubble）、插入（insertion）、选择（selection）与快速排序（quick），
 * 预生成确定性比较/交换步骤序列，保证时间轴回放与快照恢复严格一致。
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

export const STEP_INTERVAL = 0.4;

export const SORTING_ALGORITHMS = Object.freeze({
  bubble: { id: 'bubble', label: '冒泡排序', timeComplexity: 'O(n²)', spaceComplexity: 'O(1)', stable: true },
  insertion: { id: 'insertion', label: '插入排序', timeComplexity: 'O(n²)', spaceComplexity: 'O(1)', stable: true },
  selection: { id: 'selection', label: '选择排序', timeComplexity: 'O(n²)', spaceComplexity: 'O(1)', stable: false },
  quick: { id: 'quick', label: '快速排序', timeComplexity: 'O(n log n) 平均', spaceComplexity: 'O(log n)', stable: false }
});

function buildTrace(algorithm, inputValues) {
  const arr = inputValues.slice();
  const n = arr.length;
  const steps = [];
  let comparisons = 0;
  let swaps = 0;
  const sortedSet = new Set();

  function pushStep(action, description, { comparing = [], swapping = [], pivotIndex = -1 } = {}) {
    steps.push({
      stepIndex: steps.length,
      action,
      description,
      array: arr.slice(),
      comparing: comparing.slice(),
      swapping: swapping.slice(),
      pivotIndex,
      sortedIndices: [...sortedSet].sort((a, b) => a - b),
      comparisons,
      swaps
    });
  }

  pushStep('init', `初始序列 [${arr.join(', ')}]，准备执行${SORTING_ALGORITHMS[algorithm].label}`);

  if (algorithm === 'bubble') {
    for (let i = 0; i < n - 1; i += 1) {
      let swapped = false;
      for (let j = 0; j < n - 1 - i; j += 1) {
        comparisons += 1;
        pushStep('compare', `比较索引 ${j}（${arr[j]}）与 ${j + 1}（${arr[j + 1]}）`, { comparing: [j, j + 1] });
        if (arr[j] > arr[j + 1]) {
          [arr[j], arr[j + 1]] = [arr[j + 1], arr[j]];
          swaps += 1;
          swapped = true;
          pushStep('swap', `交换索引 ${j} 与 ${j + 1} → [${arr[j]}, ${arr[j + 1]}]`, { swapping: [j, j + 1] });
        }
      }
      sortedSet.add(n - 1 - i);
      if (!swapped) {
        for (let k = 0; k < n - 1 - i; k += 1) sortedSet.add(k);
        break;
      }
    }
    for (let k = 0; k < n; k += 1) sortedSet.add(k);
  } else if (algorithm === 'insertion') {
    sortedSet.add(0);
    for (let i = 1; i < n; i += 1) {
      let j = i;
      while (j > 0) {
        comparisons += 1;
        pushStep('compare', `比较待插元素 ${arr[j]} 与前驱 ${arr[j - 1]}`, { comparing: [j - 1, j] });
        if (arr[j - 1] > arr[j]) {
          [arr[j - 1], arr[j]] = [arr[j], arr[j - 1]];
          swaps += 1;
          pushStep('swap', `前移插入：交换索引 ${j - 1} 与 ${j}`, { swapping: [j - 1, j] });
          j -= 1;
        } else {
          break;
        }
      }
      sortedSet.add(i);
    }
  } else if (algorithm === 'selection') {
    for (let i = 0; i < n - 1; i += 1) {
      let minIdx = i;
      for (let j = i + 1; j < n; j += 1) {
        comparisons += 1;
        pushStep('compare', `在未排序区寻找最小值：比较 ${arr[minIdx]} 与 ${arr[j]}`, { comparing: [minIdx, j], pivotIndex: minIdx });
        if (arr[j] < arr[minIdx]) minIdx = j;
      }
      if (minIdx !== i) {
        [arr[i], arr[minIdx]] = [arr[minIdx], arr[i]];
        swaps += 1;
        pushStep('swap', `将最小值 ${arr[i]} 交换至位置 ${i}`, { swapping: [i, minIdx] });
      }
      sortedSet.add(i);
    }
    sortedSet.add(n - 1);
  } else if (algorithm === 'quick') {
    function quicksort(lo, hi) {
      if (lo > hi) return;
      if (lo === hi) {
        sortedSet.add(lo);
        return;
      }
      const pivot = arr[hi];
      let i = lo;
      for (let j = lo; j < hi; j += 1) {
        comparisons += 1;
        pushStep('compare', `与基准值 ${pivot}（索引 ${hi}）比较元素 ${arr[j]}`, { comparing: [j, hi], pivotIndex: hi });
        if (arr[j] <= pivot) {
          if (i !== j) {
            [arr[i], arr[j]] = [arr[j], arr[i]];
            swaps += 1;
            pushStep('swap', `划分交换索引 ${i} 与 ${j}`, { swapping: [i, j], pivotIndex: hi });
          }
          i += 1;
        }
      }
      if (i !== hi) {
        [arr[i], arr[hi]] = [arr[hi], arr[i]];
        swaps += 1;
        pushStep('swap', `将基准值 ${arr[i]} 归位至索引 ${i}`, { swapping: [i, hi], pivotIndex: i });
      }
      sortedSet.add(i);
      quicksort(lo, i - 1);
      quicksort(i + 1, hi);
    }
    quicksort(0, n - 1);
  }

  pushStep('done', `排序完成：[${arr.join(', ')}]（共比较 ${comparisons} 次、交换 ${swaps} 次）`);
  return steps;
}

function createEntry(obj) {
  const { algorithm, values } = obj.params;
  const trace = buildTrace(algorithm, values);
  const spec = SORTING_ALGORITHMS[algorithm];
  return {
    id: obj.id,
    position: obj.position.slice(),
    algorithm,
    algorithmLabel: spec.label,
    timeComplexity: spec.timeComplexity,
    spaceComplexity: spec.spaceComplexity,
    stable: spec.stable,
    initialValues: values.slice(),
    trace
  };
}

export function createSortingModel(rawScene) {
  const scene = validateScene(rawScene);
  if (scene.modelId !== 'sorting') {
    throw createValidationError('modelId', 'MODEL_MISMATCH', `期望模型 sorting，实际为 ${scene.modelId}`);
  }

  const signature = sceneSignature(scene);
  let entries = scene.objects.map(createEntry);
  let time = 0;
  let disposed = false;

  function ensureActive(action) {
    if (disposed) {
      throw createValidationError('model', 'MODEL_DISPOSED', `排序模型已释放，无法执行 ${action}`);
    }
  }

  function buildObjectSample(entry) {
    const maxIndex = entry.trace.length - 1;
    const idx = Math.max(0, Math.min(maxIndex, Math.floor(time / STEP_INTERVAL)));
    const frame = entry.trace[idx];
    const progress = maxIndex > 0 ? idx / maxIndex : 1;
    return {
      id: entry.id,
      position: entry.position.slice(),
      algorithm: entry.algorithm,
      algorithmLabel: entry.algorithmLabel,
      timeComplexity: entry.timeComplexity,
      spaceComplexity: entry.spaceComplexity,
      stable: entry.stable,
      initialValues: entry.initialValues.slice(),
      stepIndex: idx,
      totalSteps: maxIndex,
      progress: normalizeZero(progress),
      isComplete: idx >= maxIndex,
      action: frame.action,
      description: frame.description,
      array: frame.array.slice(),
      comparing: frame.comparing.slice(),
      swapping: frame.swapping.slice(),
      pivotIndex: frame.pivotIndex,
      sortedIndices: frame.sortedIndices.slice(),
      comparisons: frame.comparisons,
      swaps: frame.swaps
    };
  }

  return {
    modelId: 'sorting',
    modelVersion: MODEL_VERSION,

    step(dtSeconds) {
      ensureActive('step');
      const dt = assertFiniteDt(dtSeconds);
      if (dt === 0) return;
      time = normalizeZero(time + dt);
    },

    sample() {
      ensureActive('sample');
      return deepClone({
        source: 'simulation',
        modelId: 'sorting',
        modelVersion: MODEL_VERSION,
        time,
        stepInterval: STEP_INTERVAL,
        objects: entries.map(buildObjectSample)
      });
    },

    snapshot() {
      ensureActive('snapshot');
      return deepClone({
        schemaVersion: SCHEMA_VERSION,
        modelId: 'sorting',
        modelVersion: MODEL_VERSION,
        signature,
        scene,
        time,
        carry: 0,
        state: entries.map((e) => ({ id: e.id }))
      });
    },

    restore(snapshot) {
      ensureActive('restore');
      if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
        throw createValidationError('snapshot', 'INVALID_SNAPSHOT', '快照必须是对象');
      }
      if (snapshot.modelId !== 'sorting') {
        throw createValidationError('snapshot.modelId', 'SNAPSHOT_MODEL_MISMATCH', `快照模型不匹配：实际为 ${snapshot.modelId}`);
      }
      if (snapshot.modelVersion !== MODEL_VERSION) {
        throw createValidationError('snapshot.modelVersion', 'SNAPSHOT_VERSION_MISMATCH', '快照版本不匹配');
      }
      if (typeof snapshot.signature !== 'string' || snapshot.signature !== signature) {
        throw createValidationError('snapshot.signature', 'SNAPSHOT_CONFIG_MISMATCH', '快照配置签名与当前排序场景不匹配');
      }
      if (!isFiniteNumber(snapshot.time) || snapshot.time < 0) {
        throw createValidationError('snapshot.time', 'INVALID_SNAPSHOT_STATE', '快照仿真时间非法');
      }
      time = normalizeZero(snapshot.time);
    },

    reset() {
      ensureActive('reset');
      entries = scene.objects.map(createEntry);
      time = 0;
    },

    dispose() {
      disposed = true;
    }
  };
}
