/**
 * C01 计算模型统一 ES Module 入口。
 * 供前端（js/features/exploration/src/model-host.js）与 Node.js 测试/AI 后端直接导入。
 */

import {
  MATRIX_LIMITS,
  MEASUREMENT_LIMITS,
  MODEL_VERSION,
  PENDULUM_LIMITS,
  SCHEMA_VERSION,
  SORTING_LIMITS,
  SPRING_LIMITS,
  SUPPORTED_MODELS,
  SURFACE_LIMITS,
  createValidationError,
  sceneSignature,
  validateScene
} from './contract-guard.mjs';
import { createMatrixModel } from './matrix2d.mjs';
import { createPendulumModel } from './pendulum.mjs';
import { createSpringCartModel } from './spring-cart.mjs';
import { createSurfaceIntegralModel, SURFACE_FUNCTIONS, evaluateSurface } from './surface-integral.mjs';
import { createSortingModel, SORTING_ALGORITHMS } from './sorting.mjs';
import { summarizeObservations } from './observations.mjs';
import { getPresetById, presets } from './presets.mjs';
import { getLessonByModelId, lessons } from './lessons.mjs';

/**
 * 按共同接口约定创建计算模型实例。
 * @param {Record<string, any>} scene
 * @returns {{
 *   modelId: string,
 *   modelVersion: number,
 *   step: (dtSeconds: number) => void,
 *   sample: () => Record<string, any>,
 *   snapshot: () => Record<string, any>,
 *   restore: (snapshot: Record<string, any>) => void,
 *   reset: () => void,
 *   dispose: () => void,
 *   getObservations: () => Record<string, any>
 * }}
 */
export function createModel(scene) {
  const normalizedScene = validateScene(scene);
  let instance;
  switch (normalizedScene.modelId) {
    case 'pendulum': instance = createPendulumModel(normalizedScene); break;
    case 'matrix2d': instance = createMatrixModel(normalizedScene); break;
    case 'spring-cart': instance = createSpringCartModel(normalizedScene); break;
    case 'surface-integral': instance = createSurfaceIntegralModel(normalizedScene); break;
    case 'sorting': instance = createSortingModel(normalizedScene); break;
    default:
      throw createValidationError('modelId', 'UNSUPPORTED_MODEL', `不支持的模型：${normalizedScene.modelId}`);
  }

  return {
    ...instance,
    getObservations() {
      return summarizeObservations(instance.sample(), normalizedScene);
    }
  };
}

export {
  MATRIX_LIMITS,
  MEASUREMENT_LIMITS,
  MODEL_VERSION,
  PENDULUM_LIMITS,
  SCHEMA_VERSION,
  SORTING_ALGORITHMS,
  SORTING_LIMITS,
  SPRING_LIMITS,
  SUPPORTED_MODELS,
  SURFACE_FUNCTIONS,
  SURFACE_LIMITS,
  createValidationError,
  evaluateSurface,
  getLessonByModelId,
  getPresetById,
  lessons,
  presets,
  sceneSignature,
  summarizeObservations,
  validateScene
};
