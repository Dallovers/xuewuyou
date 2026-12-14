/**
 * C06 教学内容、模型假设、参考数值、客观检测题与三方统一验收指令集。
 */

import { MODEL_VERSION, deepClone } from './contract-guard.mjs';
import { THEORETICAL_ASSUMPTIONS } from './pendulum.mjs';
import { SPRING_ASSUMPTIONS } from './spring-cart.mjs';

export const lessons = [
  {
    id: 'lesson-pendulum',
    modelId: 'pendulum',
    modelVersion: MODEL_VERSION,
    title: '单摆运动规律与控制变量探究',
    subject: '大学物理 / 普通力学',
    presetIds: [
      'pendulum-length-compare',
      'pendulum-mass-compare',
      'pendulum-damping-compare',
      'pendulum-mars-gravity'
    ],
    researchQuestion: '单摆的摆动周期由哪些物理量决定？摆长、摆球质量、重力加速度与阻尼分别影响周期还是机械能？',
    predictionPrompt: '运行实验前请先写下你的预测：当摆长变为原来的 2 倍、质量变为原来的 6 倍时，周期和机械能各自会如何变化？',
    defaults: {
      length: 1,
      mass: 1,
      theta0Deg: 10,
      theta0Rad: 10 * (Math.PI / 180),
      omega0: 0,
      damping: 0,
      gravity: 9.81
    },
    steps: [
      '载入「单摆 · 摆长对照（1 m 与 2 m）」预设，确认两个摆的质量、初始角（10°）和重力（9.81 m/s²）均相同。',
      '点击开始运行至少 10 秒，等待两组摆均出现实测周期，观察右侧角度曲线与周期数据。',
      '记录本轮运行后，切换到「质量影响」与「阻尼衰减」预设，或单独把重力改为 3.71 m/s² 进行对照。',
      '暂停后拖动时间轴回到第 5 秒并继续运行，验证快照恢复后的曲线连续性。'
    ],
    observationPoints: [
      '1 m 与 2 m 摆长下的实测周期比值应接近 √2 ≈ 1.414。',
      '仅改变质量（0.5 kg 与 3 kg）时，两条角度曲线完全重合，但机械能严格按质量比（1 : 6）放大。',
      '无阻尼运行 30 s 时机械能保持守恒（相对漂移 < 0.1%）；加入 0.25 s⁻¹ 阻尼后振幅与机械能随时间指数衰减。'
    ],
    commonMisconceptions: [
      '误认为摆球越重摆得越快或越慢（实际上单摆角加速度 -(g/L)sinθ 与质量无关）。',
      '忽视小角度前提：当初始角很大（例如 60°）时，真实非线性周期会显著大于小角度公式 T = 2π√(L/g)。'
    ],
    assumptions: THEORETICAL_ASSUMPTIONS.slice(),
    formulaConditions: [
      {
        name: '小角度理论周期公式',
        formula: 'T = 2π√(L/g)',
        conditions: '要求 θ₀ 足够小（sinθ ≈ θ）、damping = 0 且理想质点/轻绳成立。'
      },
      {
        name: '单摆机械能公式',
        formula: 'E = 0.5·m·L²·ω² + m·g·L·(1 - cosθ)',
        conditions: '以最低点 θ = 0 为重力势能零点；damping = 0 时机械能守恒。'
      }
    ],
    referenceResults: [
      {
        id: 'ref-pendulum-1m-small',
        description: 'L=1 m, g=9.81 m/s², θ₀=0.01 rad, damping=0',
        params: { length: 1, mass: 1, theta0: 0.01, omega0: 0, damping: 0, gravity: 9.81 },
        expectedTheoreticalPeriod: 2 * Math.PI * Math.sqrt(1 / 9.81),
        maxRelativePeriodError: 0.005
      },
      {
        id: 'ref-pendulum-2m-small',
        description: 'L=2 m, g=9.81 m/s², θ₀=0.01 rad, damping=0（与 1 m 周期比接近 √2）',
        params: { length: 2, mass: 1, theta0: 0.01, omega0: 0, damping: 0, gravity: 9.81 },
        expectedTheoreticalPeriod: 2 * Math.PI * Math.sqrt(2 / 9.81),
        expectedRatioTo1m: Math.SQRT2,
        maxRelativePeriodError: 0.005
      },
      {
        id: 'ref-pendulum-mars',
        description: 'L=1 m, g=3.71 m/s²（火星重力）, θ₀=10°, damping=0',
        params: { length: 1, mass: 1, theta0: 10 * (Math.PI / 180), omega0: 0, damping: 0, gravity: 3.71 },
        expectedTheoreticalPeriod: 2 * Math.PI * Math.sqrt(1 / 3.71),
        maxRelativePeriodError: 0.005
      }
    ],
    quiz: {
      id: 'quiz-pendulum-1',
      knowledgePoint: '单摆周期决定因素与机械能',
      question: '保持重力加速度 g 和小初始摆角不变，将单摆摆长从 1 米增加到 4 米，并将摆球质量从 1 千克增加到 2 千克，小角度近似下的单摆周期会如何变化？',
      options: [
        '变为原来的 2 倍',
        '变为原来的 4 倍',
        '变为原来的 2√2 倍',
        '保持不变'
      ],
      answerIndex: 0,
      answerKey: 'A',
      explanation: '由小角度理论周期公式 T = 2π√(L/g) 可知，周期与 √L 成正比而与摆球质量 m 无关；摆长由 1 m 变为 4 m（4 倍）时，周期变为 √4 = 2 倍。'
    },
    acceptancePrompts: {
      create: [
        '创建两个摆长分别为 1 米和 2 米的单摆，初始角都是 10 度'
      ],
      modify: [
        '把左边摆长改成 1.5 米',
        '把重力改成 3.71',
        '再增加一个 0.8 米的摆',
        '删除刚加的摆'
      ],
      outOfRange: [
        '把初始摆角改成 1000 度'
      ],
      unsupported: [
        '创建一个弹簧小车耦合振动实验'
      ]
    }
  },
  {
    id: 'lesson-matrix2d',
    modelId: 'matrix2d',
    modelVersion: MODEL_VERSION,
    title: '二维矩阵线性变换与几何退化',
    subject: '线性代数',
    presetIds: [
      'matrix-rotate-90',
      'matrix-scale-anisotropic',
      'matrix-singular-projection'
    ],
    researchQuestion: '2×2 矩阵的列向量、行列式与输入向量的几何变换之间有什么对应关系？当行列式为 0 时空间会发生什么现象？',
    predictionPrompt: '运行前请预测：矩阵 [[0,-1],[1,0]] 作用在标准基 [1,0] 和 [0,1] 上分别得到什么向量？单位正方形的面积会变吗？',
    defaults: {
      matrix: [
        [0, -1],
        [1, 0]
      ],
      vectors: [
        [1, 0],
        [0, 1]
      ],
      transitionDuration: 2.0
    },
    steps: [
      '载入「矩阵 · 逆时针旋转 90°」预设，观察矩阵 [[0,-1],[1,0]] 的两列与标准基 [1,0]、[0,1] 变换结果之间的对应关系。',
      '运行动画观察 0% → 100% 的线性过渡，注意最终结果严格由 Mv 计算。',
      '切换到「非等比缩放」与「奇异退化投影」预设，对比行列式非零与 det(M)=0 时的面积缩放与秩变化。'
    ],
    observationPoints: [
      '矩阵的第一列即基向量 î=[1,0] 变换后的位置，第二列即基向量 ĵ=[0,1] 变换后的位置。',
      '行列式的绝对值 |det(M)| 等于单位正方形变换后的面积缩放倍数。',
      '奇异矩阵 [[1,0],[0,0]] 的 det(M)=0、rank=1，把所有二维向量压缩到一维 X 轴上，且该变换不可逆。'
    ],
    commonMisconceptions: [
      '把矩阵行与列混淆，误以为第一行代表基向量 î 的像（实际第一列才是 M·[1,0]ᵀ）。',
      '把动画过渡过程中的中间插值向量误认为矩阵乘法的中间幂次（实际插值仅用于可视化展示起点到终点的连续过渡）。'
    ],
    assumptions: [
      '变换在二维欧氏平面 ℝ² 中进行，以原点 [0,0] 为固定不动点',
      '动画显示进度 progress ∈ [0, 1] 采用线性过渡 (1 - p)·v + p·(Mv)，仅作视觉引导，最终输出恒为精确矩阵乘法 Mv',
      '矩阵元素与输入向量坐标均限制在 [-5, 5] 有限实数范围内'
    ],
    formulaConditions: [
      {
        name: '二维矩阵向量乘法',
        formula: 'M·v = [[a,b],[c,d]]·[x,y]ᵀ = [a·x + b·y, c·x + d·y]ᵀ',
        conditions: '适用于任意 2×2 实矩阵与二维列向量。'
      },
      {
        name: '二维行列式与奇异性判据',
        formula: 'det(M) = a·d - b·c',
        conditions: '|det(M)| 为面积缩放比例；det(M) = 0 时矩阵奇异（不可逆，降维）。'
      }
    ],
    referenceResults: [
      {
        id: 'ref-matrix-rotate90',
        description: '逆时针旋转 90° 矩阵 [[0,-1],[1,0]]',
        matrix: [
          [0, -1],
          [1, 0]
        ],
        vectors: [
          { input: [1, 0], expectedOutput: [0, 1] },
          { input: [0, 1], expectedOutput: [-1, 0] }
        ],
        expectedDeterminant: 1,
        expectedRank: 2,
        expectedSingular: false
      },
      {
        id: 'ref-matrix-scale',
        description: '非等比缩放矩阵 [[2,0],[0,0.5]]',
        matrix: [
          [2, 0],
          [0, 0.5]
        ],
        vectors: [
          { input: [1, 0], expectedOutput: [2, 0] },
          { input: [0, 1], expectedOutput: [0, 0.5] },
          { input: [1, 1], expectedOutput: [2, 0.5] }
        ],
        expectedDeterminant: 1,
        expectedRank: 2,
        expectedSingular: false
      },
      {
        id: 'ref-matrix-singular',
        description: '奇异投影矩阵 [[1,0],[0,0]]',
        matrix: [
          [1, 0],
          [0, 0]
        ],
        vectors: [
          { input: [1, 0], expectedOutput: [1, 0] },
          { input: [0, 1], expectedOutput: [0, 0] },
          { input: [2, 3], expectedOutput: [2, 0] }
        ],
        expectedDeterminant: 0,
        expectedRank: 1,
        expectedSingular: true
      }
    ],
    quiz: {
      id: 'quiz-matrix2d-1',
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
      explanation: '矩阵乘法 [[0,-1],[1,0]]·[1,0]ᵀ = [0·1 + (-1)·0, 1·1 + 0·0]ᵀ = [0, 1]；行列式 det(M) = 0·0 - (-1)·1 = 1 ≠ 0，说明保持面积与定向且可逆。'
    },
    acceptancePrompts: {
      create: [
        '创建把向量逆时针旋转 90 度的矩阵示例'
      ],
      modify: [
        '把矩阵改成 [[2, 0], [0, 0.5]]',
        '把矩阵改成奇异投影矩阵 [[1, 0], [0, 0]]'
      ],
      outOfRange: [
        '把矩阵元素改成 10'
      ],
      unsupported: [
        '创建一个电磁场粒子回旋实验'
      ]
    }
  },
  {
    id: 'lesson-spring-cart',
    modelId: 'spring-cart',
    modelVersion: MODEL_VERSION,
    title: '弹簧振子简谐运动与阻尼衰减',
    subject: '大学物理 / 振动与波',
    presetIds: ['spring-damping-compare', 'spring-stiffness-compare'],
    researchQuestion: '弹簧劲度系数 k、小车质量 m 和阻尼系数 c 如何分别决定振动的固有周期、阻尼形态与机械能衰减？',
    predictionPrompt: '运行前预测：将劲度系数 k 增大为原来的 4 倍，小车周期和初始弹性势能各自会怎么变？',
    defaults: { mass: 1, stiffness: 16, damping: 0, x0: 1.2, v0: 0 },
    steps: [
      '载入「弹簧 · 无阻尼与欠阻尼对照」预设，运行 8 秒观察两辆小车的位移曲线与能量变化。',
      '切换到「劲度系数对照（16 vs 64 N/m）」，验证 k 扩大 4 倍后实测周期缩短为一半。',
      '增大阻尼系数 c 观察欠阻尼（ζ<1）向临界阻尼（ζ=1）和过阻尼（ζ>1）的过渡。'
    ],
    observationPoints: [
      '无阻尼弹簧振子机械能守恒，实测周期与 T₀ = 2π√(m/k) 误差小于 0.1%。',
      '劲度系数 k 从 16 N/m 变为 64 N/m 时，周期从 1.571 s 缩短至 0.785 s（比例 2:1）。',
      '有阻尼时振幅指数衰减，阻尼比 ζ = c / (2√(km)) 决定是否还能产生振荡。'
    ],
    commonMisconceptions: [
      '误认为初始拉伸越大振动周期越长（理想胡克定律下简谐振动具有等时性，周期与振幅无关）。'
    ],
    assumptions: SPRING_ASSUMPTIONS.slice(),
    formulaConditions: [
      { name: '无阻尼固有周期', formula: 'T₀ = 2π√(m/k)', conditions: '要求理想线性弹簧且 c = 0。' },
      { name: '阻尼比与能量', formula: 'ζ = c/(2√(km)), E = ½mv² + ½kx²', conditions: 'ζ<1 欠阻尼，ζ=1 临界阻尼，ζ>1 过阻尼。' }
    ],
    referenceResults: [
      { id: 'ref-spring-k16', params: { mass: 1, stiffness: 16, damping: 0, x0: 1, v0: 0 }, expectedPeriod: Math.PI / 2, maxRelErr: 0.002 },
      { id: 'ref-spring-k64', params: { mass: 1, stiffness: 64, damping: 0, x0: 1, v0: 0 }, expectedPeriod: Math.PI / 4, maxRelErr: 0.002 }
    ],
    quiz: {
      id: 'quiz-spring-1',
      knowledgePoint: '弹簧振子周期、阻尼比与能量守恒',
      question: '无阻尼理想弹簧振子中，若保持小车质量 m 不变，将弹簧劲度系数 k 增大为原来的 4 倍，其固有振动周期 T₀ = 2π√(m/k) 会如何变化？',
      options: ['变为原来的 1/2', '变为原来的 2 倍', '变为原来的 1/4', '保持不变'],
      answerIndex: 0,
      answerKey: 'A',
      explanation: '固有周期 T₀ = 2π√(m/k) 与 √k 成反比；k 增大为 4 倍时，T₀ 缩短为原来的 1/√4 = 1/2。'
    },
    acceptancePrompts: {
      create: ['创建两个劲度系数为 16 和 64 的弹簧振子对比'],
      modify: ['把 spring-1 的阻尼改成 0.8'],
      outOfRange: ['把劲度系数改成 500'],
      unsupported: ['创建量子隧穿波包实验']
    }
  },
  {
    id: 'lesson-surface-integral',
    modelId: 'surface-integral',
    modelVersion: MODEL_VERSION,
    title: '二元曲面与二重积分几何意义',
    subject: '高等数学 / 多元微积分',
    presetIds: ['surface-paraboloid', 'surface-saddle-symmetry', 'surface-gaussian'],
    researchQuestion: '二重积分 ∬_D f(x,y) dA 如何通过中点黎曼柱体之和逼近？加密网格 N 与区域对称性分别带来什么影响？',
    predictionPrompt: '运行前预测：在 [-2,2]×[-2,2] 上对马鞍面 z=(x²-y²)/3 求二重积分，结果会是正数、负数还是 0？',
    defaults: { fnId: 'paraboloid', xMin: -2, xMax: 2, yMin: -2, yMax: 2, gridN: 10 },
    steps: [
      '载入抛物面预设并运行，观察黎曼柱体逐步覆盖积分区域，记录 N=10 时的黎曼和与解析积分误差。',
      '将网格划分数 N 从 6 逐步提高到 20，观察中点黎曼和误差按 O(1/N²) 显著缩小。',
      '切换到马鞍面预设，验证对称区域正负体积精确抵消为 0。'
    ],
    observationPoints: [
      '中点黎曼和把矩形区域切分为 N×N 个小柱体，总体积逼近二重积分精确值。',
      '网格划分数 N 翻倍时，中点法则误差大约缩小为原来的 1/4。',
      '当曲面部分位于 z < 0 下方时，积分值为带符号的净体积。'
    ],
    commonMisconceptions: [
      '误认为二重积分一定非负（当 f(x,y) < 0 时该部分贡献负体积）。'
    ],
    assumptions: [
      '被积函数在闭矩形区域 [xMin,xMax]×[yMin,yMax] 上连续可积',
      '中点法则使用每个子矩形中心点高度乘以子面积 Δx·Δy 近似体积',
      '积分上下界满足 -3 ≤ xMin < xMax ≤ 3、-3 ≤ yMin < yMax ≤ 3 且网格划分数 N ∈ [4, 24]'
    ],
    formulaConditions: [
      { name: '中点黎曼和', formula: 'S_N = Σ f(x_i*, y_j*) · Δx · Δy', conditions: '二阶精度 O(h²)，N 越大越接近精确值。' },
      { name: '矩形域累次积分', formula: '∬_D f(x,y) dA = ∫[xMin,xMax] ∫[yMin,yMax] f(x,y) dy dx', conditions: '富比尼定理适用于连续函数。' }
    ],
    referenceResults: [
      { id: 'ref-surface-paraboloid', params: { fnId: 'paraboloid', xMin: -2, xMax: 2, yMin: -2, yMax: 2, gridN: 12 }, expectedIntegral: 128 / 9 },
      { id: 'ref-surface-saddle', params: { fnId: 'saddle', xMin: -2, xMax: 2, yMin: -2, yMax: 2, gridN: 10 }, expectedIntegral: 0 }
    ],
    quiz: {
      id: 'quiz-surface-1',
      knowledgePoint: '二重积分几何意义与中点黎曼和误差',
      question: '在对称矩形区域 [-2, 2] × [-2, 2] 上对马鞍面 z = (x² - y²) / 3 求二重积分，其精确积分值等于多少？',
      options: ['0', '32/3', '-32/3', '16'],
      answerIndex: 0,
      answerKey: 'A',
      explanation: '在对称区域 [-a,a]×[-a,a] 上，交换 x 与 y 坐标后被积函数变为相反数（奇对称抵消），正负体积严格抵消，故二重积分精确为 0。'
    },
    acceptancePrompts: {
      create: ['创建一个二维高斯曲面的二重积分实验'],
      modify: ['把网格划分数 N 改成 20'],
      outOfRange: ['把网格划分数改成 100'],
      unsupported: ['计算三维流形曲面积分']
    }
  },
  {
    id: 'lesson-sorting',
    modelId: 'sorting',
    modelVersion: MODEL_VERSION,
    title: '经典比较排序算法过程与复杂度对照',
    subject: '计算机科学 / 数据结构与算法',
    presetIds: ['sorting-bubble-basic', 'sorting-quick-compare'],
    researchQuestion: '冒泡排序、插入排序、选择排序与快速排序在相同输入数组上的比较次数、交换次数和执行过程有何差异？',
    predictionPrompt: '运行前预测：对同一个无序数组 [38, 15, 62, 27, 9, 51, 23, 44]，冒泡排序和快速排序哪种比较次数更少？',
    defaults: { algorithm: 'bubble', values: [38, 15, 62, 27, 9, 51, 23, 44] },
    steps: [
      '载入「排序 · 冒泡排序逐步演示」，运行观察红色交换与橙色比较柱体的移动，记录总比较与交换次数。',
      '将算法切换为快速排序或插入排序，用相同数组重新运行并对比统计数据。',
      '暂停后拖动时间轴回到任意比较步骤，观察数组局部有序性如何逐步建立。'
    ],
    observationPoints: [
      '每轮冒泡会把当前未排序区最大值移至最右端；快速排序通过基准值划分把数组拆成左右子问题。',
      '相同随机数据下，快速排序平均比较次数明显低于 O(n²) 的冒泡排序。',
      '选择排序交换次数至多 n-1 次，但比较次数恒为 n(n-1)/2。'
    ],
    commonMisconceptions: [
      '误认为快速排序在任何输入下都是最快的（已完全有序或逆序且选端点作基准时，快速排序会退化为 O(n²)）。'
    ],
    assumptions: [
      '比较排序模型基于元素两两大小比较与位置交换',
      '每 0.4 秒推进一个离散算法步，快照与时间轴可精确回到任意步骤',
      '待排序数组长度为 3–16 个 [-100, 100] 范围内的有限实数，按升序排列'
    ],
    formulaConditions: [
      { name: 'O(n²) 简单排序', formula: '冒泡 / 插入 / 选择：最坏比较 ~ n(n-1)/2', conditions: '适合小规模或近乎有序数据（插入排序）。' },
      { name: '分治快速排序', formula: '平均 O(n log n)，最坏 O(n²)', conditions: '原地划分、空间 O(log n)，非稳定排序。' }
    ],
    referenceResults: [
      { id: 'ref-sort-bubble', algorithm: 'bubble', values: [5, 1, 4, 2, 8], expectedSorted: [1, 2, 4, 5, 8] },
      { id: 'ref-sort-quick', algorithm: 'quick', values: [38, 15, 62, 27, 9, 51, 23, 44], expectedSorted: [9, 15, 23, 27, 38, 44, 51, 62] }
    ],
    quiz: {
      id: 'quiz-sorting-1',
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
    },
    acceptancePrompts: {
      create: ['创建一个用快速排序排列 [50, 12, 88, 34, 7, 65] 的可视化实验'],
      modify: ['把排序算法切换成插入排序'],
      outOfRange: ['把数组长度改成 50 个数'],
      unsupported: ['创建红黑树旋转实验']
    }
  }
];

/**
 * 按模型 ID 获取教学课程深拷贝副本。
 * @param {string} modelId
 * @returns {Record<string, any> | null}
 */
export function getLessonByModelId(modelId) {
  const found = lessons.find((item) => item.modelId === modelId);
  return found ? deepClone(found) : null;
}
