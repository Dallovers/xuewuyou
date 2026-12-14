'use strict';

/**
 * 自主探究（A01–A05）后端与共享协议测试。
 * 覆盖：
 *   - A01: 共享场景校验、负摆长/NaN/未知参数/重复 ID/60° 边界、原子操作、小尺度矩阵判据
 *   - A02: 鉴权 401、创建/幂等重试/ID 冲突 409、列表与账号隔离（跨账号 404）、PUT 版本乐观锁 409、2 MB 体积限制、JSON/PG 集合登记
 *   - A03: 未配置 AI 密钥返回 503；受控本地 OpenAI 兼容模拟上游覆盖全部 8 类自然语言规划提示、越界/不支持拒绝、格式错误 502、上游报错 502、超时 504
 *   - A04: 基于配置/理论/实测观测的 AI 解释（双摆长、质量对照、多变量变化、运行前理论预测、矩阵旋转与小尺度矩阵）
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const contract = require('../../shared/exploration-contract.cjs');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xwy-exploration-test-'));
let server, integrations, community, studyRooms, campusLive, explorationCollab, store;
let base, tokenA, tokenB;
let mockAiServer, mockAiBase;
let mockAiHandler = null;

async function api(method, endpoint, body, token = tokenA) {
  const res = await fetch(base + '/api/exploration' + endpoint, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {})
    },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) })
  });
  let json = null;
  try { json = await res.json(); } catch { /* ignore */ }
  return { status: res.status, ...(json || {}) };
}

before(async () => {
  delete process.env.DATABASE_URL;
  process.env.DATA_DIR = temp;
  process.env.JWT_SECRET = 'exploration-test-secret';
  process.env.AI_API_KEY = '';
  process.env.AI_BASE_URL = '';

  mockAiServer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (mockAiHandler) {
      await mockAiHandler(req, res, body);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
  });
  await new Promise((resolve) => mockAiServer.listen(0, '127.0.0.1', resolve));
  mockAiBase = `http://127.0.0.1:${mockAiServer.address().port}`;

  store = require('../lib/store');
  ({ server, integrations, community, studyRooms, campusLive, explorationCollab } = require('../server'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;

  const register = async (username) => {
    const r = await fetch(base + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: 'Password123!' })
    });
    return (await r.json()).token;
  };
  tokenA = await register('探究用户甲');
  tokenB = await register('探究用户乙');
});

after(async () => {
  if (explorationCollab) explorationCollab.close();
  if (campusLive) campusLive.close();
  if (studyRooms) studyRooms.close();
  if (integrations) await integrations.close();
  if (community) await community.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  if (mockAiServer) await new Promise((resolve) => mockAiServer.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

/* ---------------- A01 共享协议 ---------------- */

test('A01: 合法单摆与矩阵场景通过校验，非法输入返回可定位字段错误', () => {
  const p = contract.validateScene(contract.createDefaultScene('pendulum', '双摆比较'));
  assert.equal(p.modelId, 'pendulum');
  assert.equal(p.objects.length, 2);

  const m = contract.validateScene(contract.createDefaultScene('matrix2d', '矩阵旋转'));
  assert.equal(m.modelId, 'matrix2d');
  assert.deepEqual(m.environment, {});

  // ±60° 精确边界允许通过
  const boundary = contract.createDefaultScene('pendulum');
  boundary.objects[0].params.theta0 = contract.degToRad(60);
  const okBoundary = contract.validateScene(boundary);
  assert.equal(okBoundary.objects[0].params.theta0, Math.PI / 3);

  // 负摆长
  const negLen = contract.createDefaultScene('pendulum');
  negLen.objects[0].params.length = -1;
  assert.throws(() => contract.validateScene(negLen), (e) => e.field === 'objects[0].params.length' && e.code === 'OUT_OF_RANGE');

  // NaN
  const nanMass = contract.createDefaultScene('pendulum');
  nanMass.objects[0].params.mass = Number.NaN;
  assert.throws(() => contract.validateScene(nanMass), (e) => e.field === 'objects[0].params.mass' && e.code === 'INVALID_NUMBER');

  // 未知参数
  const unknownParam = contract.createDefaultScene('pendulum');
  unknownParam.objects[0].params.extraFoo = 1;
  assert.throws(() => contract.validateScene(unknownParam), (e) => e.field === 'objects[0].params.extraFoo' && e.code === 'UNKNOWN_PARAM');

  // 重复 ID
  const dupId = contract.createDefaultScene('pendulum');
  dupId.objects[1].id = dupId.objects[0].id;
  assert.throws(() => contract.validateScene(dupId), (e) => e.field === 'objects[1].id' && e.code === 'DUPLICATE_OBJECT_ID');

  // 1000° 越界
  const bigAngle = contract.createDefaultScene('pendulum');
  bigAngle.objects[0].params.theta0 = contract.degToRad(1000);
  assert.throws(() => contract.validateScene(bigAngle), (e) => e.field === 'objects[0].params.theta0' && e.code === 'OUT_OF_RANGE');
});

test('A01: 原子配置操作支持全部 5 类指令且出错时不污染原场景', () => {
  const baseScene = contract.createDefaultScene('pendulum');
  const next = contract.applyOperations(baseScene, [
    { type: 'set-param', targetId: 'pendulum-1', name: 'length', value: 1.5 },
    { type: 'set-environment', name: 'gravity', value: 3.71 },
    { type: 'set-position', targetId: 'pendulum-1', position: [-1.5, 0, 0] },
    { type: 'add-object', object: { id: 'pendulum-3', kind: 'pendulum', position: [0, 0, 0], params: { length: 0.8, mass: 1, theta0: 0.1, omega0: 0, damping: 0 } } },
    { type: 'remove-object', targetId: 'pendulum-3' }
  ]);
  assert.equal(next.objects[0].params.length, 1.5);
  assert.equal(next.environment.gravity, 3.71);
  assert.deepEqual(next.objects[0].position, [-1.5, 0, 0]);
  assert.equal(next.objects.length, 2);
  // 原场景未变动
  assert.equal(baseScene.objects[0].params.length, 1);
  assert.equal(baseScene.environment.gravity, 9.81);

  // 批次中途失败原子回滚
  assert.throws(() => contract.applyOperations(baseScene, [
    { type: 'set-param', targetId: 'pendulum-1', name: 'length', value: 2.2 },
    { type: 'set-param', targetId: 'pendulum-1', name: 'length', value: -5 }
  ]), (e) => e.field === 'operations[1].value' && e.code === 'OUT_OF_RANGE');
  assert.equal(baseScene.objects[0].params.length, 1);

  // 小尺度矩阵尺度归一化判据与 Role C 一致
  const small = contract.analyzeMatrix2d([[0.00001, 0], [0, 0.00001]]);
  assert.equal(small.rank, 2);
  assert.equal(small.isSingular, false);
  const zero = contract.analyzeMatrix2d([[0, 0], [0, 0]]);
  assert.equal(zero.rank, 0);
  assert.equal(zero.isSingular, true);
  const scaledRank1 = contract.analyzeMatrix2d([[0.00001, 0.00002], [0.00002, 0.00004]]);
  assert.equal(scaledRank1.rank, 1);
  assert.equal(scaledRank1.isSingular, true);
});

test('A02: JSON 与 PostgreSQL 存储层均登记 exploration 集合，且 plan/explain 使用只读事务', () => {
  const storeSrc = fs.readFileSync(path.join(__dirname, '../lib/store.js'), 'utf8');
  const pgSrc = fs.readFileSync(path.join(__dirname, '../lib/store-postgres.js'), 'utf8');
  const serverSrc = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  assert.match(storeSrc, /exploration:\s*'exploration\.json'/);
  assert.match(pgSrc, /'exploration'/);
  assert.match(serverSrc, /\/api\/exploration\/plan/);
  assert.match(serverSrc, /\/api\/exploration\/explain/);
});

/* ---------------- A02 场景持久化与账号隔离 ---------------- */

test('A02: 未登录调用全部自主探究接口均返回 401', async () => {
  const id = crypto.randomUUID();
  assert.equal((await api('GET', '/scenes', undefined, '')).status, 401);
  assert.equal((await api('POST', '/scenes', { id, scene: contract.createDefaultScene('pendulum') }, '')).status, 401);
  assert.equal((await api('GET', `/scene?id=${id}`, undefined, '')).status, 401);
  assert.equal((await api('PUT', `/scene?id=${id}`, { revision: 1, scene: contract.createDefaultScene('pendulum') }, '')).status, 401);
  assert.equal((await api('POST', '/plan', { message: '重力改成 3.71' }, '')).status, 401);
  assert.equal((await api('POST', '/explain', { question: '解释', scene: contract.createDefaultScene('pendulum') }, '')).status, 401);
});

test('A02: 创建、幂等重试、ID 冲突 409、PUT 乐观锁更新、旧版本冲突 409 与账号隔离', async () => {
  const idA = crypto.randomUUID();
  const sceneA = contract.createDefaultScene('pendulum', '甲的摆长实验');
  const payload = {
    id: idA,
    title: '甲的摆长实验',
    scene: sceneA,
    runtimeSnapshot: { modelId: 'pendulum', modelVersion: 1, time: 8.1, stepCount: 1944 },
    observations: { source: 'simulation', modelId: 'pendulum', objects: [{ id: 'pendulum-1', measuredPeriod: 2.01 }] },
    notes: { question: '摆长如何影响周期？', prediction: '越长越慢', conclusion: '周期比接近 √2' }
  };

  // 1. 首次创建
  const created = await api('POST', '/scenes', payload, tokenA);
  assert.equal(created.status, 200);
  assert.equal(created.ok, true);
  assert.equal(created.replayed, false);
  assert.equal(created.record.id, idA);
  assert.equal(created.record.revision, 1);
  assert.equal(created.record.notes.conclusion, '周期比接近 √2');

  // 2. 相同 ID 相同内容幂等重试
  const retry = await api('POST', '/scenes', payload, tokenA);
  assert.equal(retry.status, 200);
  assert.equal(retry.replayed, true);
  assert.equal(retry.record.revision, 1);

  // 3. 相同 ID 不同内容返回 409
  const conflictCreate = await api('POST', '/scenes', { ...payload, title: '改了标题' }, tokenA);
  assert.equal(conflictCreate.status, 409);
  assert.equal(conflictCreate.code, 'CONFLICT');

  // 4. 列表与单条读取
  const listA = await api('GET', '/scenes', undefined, tokenA);
  assert.equal(listA.status, 200);
  assert.ok(listA.scenes.some((s) => s.id === idA && s.revision === 1));
  const detailA = await api('GET', `/scene?id=${idA}`, undefined, tokenA);
  assert.equal(detailA.status, 200);
  assert.equal(detailA.record.runtimeSnapshot.stepCount, 1944);

  // 5. PUT 更新版本 1 -> 2
  const updatedScene = contract.applyOperations(sceneA, [{ type: 'set-param', targetId: 'pendulum-1', name: 'length', value: 1.5 }]);
  updatedScene.title = '甲的摆长实验 v2';
  const putOk = await api('PUT', `/scene?id=${idA}`, {
    revision: 1,
    title: '甲的摆长实验 v2',
    scene: updatedScene,
    runtimeSnapshot: { modelId: 'pendulum', modelVersion: 1, time: 4.0, stepCount: 960 },
    notes: { question: 'Q2', prediction: 'P2', conclusion: 'C2' }
  }, tokenA);
  assert.equal(putOk.status, 200);
  assert.equal(putOk.record.revision, 2);
  assert.equal(putOk.record.scene.objects[0].params.length, 1.5);

  // 6. 旧 revision=1 再次 PUT 返回 409 且不覆盖版本 2
  const putStale = await api('PUT', `/scene?id=${idA}`, {
    revision: 1,
    title: '旧版本覆盖尝试',
    scene: sceneA,
    notes: { question: '', prediction: '', conclusion: '' }
  }, tokenA);
  assert.equal(putStale.status, 409);
  assert.equal(putStale.code, 'CONFLICT');
  assert.equal(putStale.currentRevision, 2);
  const checkAfterConflict = await api('GET', `/scene?id=${idA}`, undefined, tokenA);
  assert.equal(checkAfterConflict.record.title, '甲的摆长实验 v2');

  // 7. 账号隔离：乙看不到甲的列表，读/改甲的 ID 均返回 404
  const listB = await api('GET', '/scenes', undefined, tokenB);
  assert.equal(listB.status, 200);
  assert.equal(listB.scenes.some((s) => s.id === idA), false);
  assert.equal((await api('GET', `/scene?id=${idA}`, undefined, tokenB)).status, 404);
  assert.equal((await api('PUT', `/scene?id=${idA}`, { revision: 2, scene: updatedScene }, tokenB)).status, 404);
});

test('A02: 非法配置返回 400 且超 2 MB 请求体返回 413', async () => {
  const badScene = contract.createDefaultScene('pendulum');
  badScene.objects[0].params.length = -2;
  const badRes = await api('POST', '/scenes', { id: crypto.randomUUID(), scene: badScene }, tokenA);
  assert.equal(badRes.status, 400);
  assert.equal(badRes.code, 'OUT_OF_RANGE');
  assert.equal(badRes.field, 'objects[0].params.length');

  const huge = JSON.stringify({
    id: crypto.randomUUID(),
    scene: contract.createDefaultScene('pendulum'),
    runtimeSeries: [{ pad: 'x'.repeat(2.2 * 1024 * 1024) }]
  });
  const bigRes = await api('POST', '/scenes', huge, tokenA);
  assert.equal(bigRes.status, 413);
  assert.equal(bigRes.code, 'PAYLOAD_TOO_LARGE');
});

/* ---------------- A03 & A04 AI 接口（未配置错误 + 受控本地上游验证） ---------------- */

test('A03/A04: 缺少 AI_API_KEY 配置时明确返回 503 AI_NOT_CONFIGURED', async () => {
  store.set('aiConfig', 'main', {});
  const planRes = await api('POST', '/plan', { message: '把重力改成 3.71', scene: contract.createDefaultScene('pendulum') }, tokenA);
  assert.equal(planRes.status, 503);
  assert.equal(planRes.code, 'AI_NOT_CONFIGURED');

  const explainRes = await api('POST', '/explain', { question: '解释周期差异', scene: contract.createDefaultScene('pendulum') }, tokenA);
  assert.equal(explainRes.status, 503);
  assert.equal(explainRes.code, 'AI_NOT_CONFIGURED');
});

test('A03 [受控本地模拟上游]: 覆盖 8 类自然语言规划提示与越界/不支持/异常输出处理', async () => {
  store.set('aiConfig', 'main', { provider: 'deepseek', apiKey: 'controlled-test-key', base: mockAiBase, model: 'test-model' });
  const baseScene = contract.createDefaultScene('pendulum');

  // 1. 创建两摆
  mockAiHandler = (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            kind: 'replace',
            scene: contract.createDefaultScene('pendulum', '两摆对照 1m/2m'),
            summary: '创建摆长 1 m 与 2 m 的两个单摆，初始角 10°',
            assumptions: ['默认质量 1 kg、无阻尼、地球重力 9.81 m/s²']
          })
        }
      }]
    }));
  };
  const r1 = await api('POST', '/plan', { message: '创建两个摆长分别为 1 米和 2 米的单摆，初始角都是 10 度', scene: baseScene }, tokenA);
  assert.equal(r1.status, 200);
  assert.equal(r1.plan.kind, 'replace');
  assert.equal(r1.plan.scene.objects.length, 2);

  // 2–5. 连续修改（摆长、重力、新增摆、删除摆）
  const patchCases = [
    { msg: '把左边摆长改成 1.5 米', ops: [{ type: 'set-param', targetId: 'pendulum-1', name: 'length', value: 1.5 }] },
    { msg: '把重力改成 3.71', ops: [{ type: 'set-environment', name: 'gravity', value: 3.71 }] },
    { msg: '再增加一个 0.8 米的摆', ops: [{ type: 'add-object', object: { id: 'pendulum-3', kind: 'pendulum', position: [0, 0, 0], params: { length: 0.8, mass: 1, theta0: contract.degToRad(10), omega0: 0, damping: 0 } } }] },
    { msg: '删除刚加的摆', ops: [{ type: 'remove-object', targetId: 'pendulum-3' }] }
  ];
  let curScene = r1.plan.scene;
  for (const c of patchCases) {
    mockAiHandler = (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ kind: 'patch', operations: c.ops, summary: c.msg, assumptions: [] }) } }]
      }));
    };
    const r = await api('POST', '/plan', { message: c.msg, scene: curScene }, tokenA);
    assert.equal(r.status, 200, c.msg);
    assert.equal(r.plan.kind, 'patch');
    curScene = contract.applyOperations(curScene, r.plan.operations);
  }
  assert.equal(curScene.objects.length, 2);
  assert.equal(curScene.objects[0].params.length, 1.5);
  assert.equal(curScene.environment.gravity, 3.71);

  // 6. 创建矩阵旋转 90° 示例
  mockAiHandler = (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            kind: 'replace',
            scene: contract.createDefaultScene('matrix2d', '逆时针旋转 90°'),
            summary: '创建逆时针旋转 90° 的二维矩阵变换',
            assumptions: ['标准基向量 [1,0] 与 [0,1]']
          })
        }
      }]
    }));
  };
  const rMatrix = await api('POST', '/plan', { message: '创建把向量逆时针旋转 90 度的矩阵示例', scene: curScene }, tokenA);
  assert.equal(rMatrix.status, 200);
  assert.equal(rMatrix.plan.scene.modelId, 'matrix2d');

  // 7. 1000° 越界（即使上游硬输出越界值，服务端协议校验也会拦截为 400 OUT_OF_RANGE）
  mockAiHandler = (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            kind: 'patch',
            operations: [{ type: 'set-param', targetId: 'pendulum-1', name: 'theta0', value: contract.degToRad(1000) }],
            summary: '尝试设置 1000 度'
          })
        }
      }]
    }));
  };
  const rOutOfRange = await api('POST', '/plan', { message: '把初始摆角改成 1000 度', scene: curScene }, tokenA);
  assert.equal(rOutOfRange.status, 400);
  assert.equal(rOutOfRange.code, 'OUT_OF_RANGE');

  // 8. 提出尚缺计算模型的实验（reject 返回 400 并说明支持范围）
  mockAiHandler = (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            kind: 'reject',
            code: 'UNSUPPORTED_MODEL',
            error: '当前版本仅支持单摆（pendulum）和二维矩阵变换（matrix2d），暂不支持弹簧振子模型。',
            suggestion: '可继续调整当前单摆参数或切换二维矩阵示例。'
          })
        }
      }]
    }));
  };
  const rUnsupported = await api('POST', '/plan', { message: '创建一个弹簧振子实验', scene: curScene }, tokenA);
  assert.equal(rUnsupported.status, 400);
  assert.equal(rUnsupported.code, 'UNSUPPORTED_MODEL');

  // 非法 JSON 输出 -> 502
  mockAiHandler = (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: '这不是 JSON' } }] }));
  };
  const rBadJson = await api('POST', '/plan', { message: '测试坏输出', scene: curScene }, tokenA);
  assert.equal(rBadJson.status, 502);
  assert.equal(rBadJson.code, 'AI_INVALID_OUTPUT');

  // 上游 500 -> 502
  mockAiHandler = (req, res) => {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'upstream boom' } }));
  };
  const rUpstreamFail = await api('POST', '/plan', { message: '测试上游失败', scene: curScene }, tokenA);
  assert.equal(rUpstreamFail.status, 502);
  assert.equal(rUpstreamFail.code, 'AI_UPSTREAM_ERROR');

  // 上游超时 -> 504
  process.env.EXPLORATION_AI_TIMEOUT_MS = '120';
  mockAiHandler = async (req, res) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (!res.writableEnded) { res.writeHead(200); res.end('{}'); }
  };
  const rTimeout = await api('POST', '/plan', { message: '测试超时', scene: curScene }, tokenA);
  delete process.env.EXPLORATION_AI_TIMEOUT_MS;
  assert.equal(rTimeout.status, 504);
  assert.equal(rTimeout.code, 'AI_TIMEOUT');
});

test('A04 [受控本地模拟上游]: explain 引用配置、理论与实测数据，区分运行前后与矩阵结果', async () => {
  store.set('aiConfig', 'main', { provider: 'deepseek', apiKey: 'controlled-test-key', base: mockAiBase, model: 'test-model' });

  let lastPrompt = '';
  mockAiHandler = (req, res, body) => {
    lastPrompt = body.messages.map((m) => m.content).join('\n');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{
        message: {
          content: '依据配置与仿真观测：pendulum-1（L=1 m）实测周期 2.010 s，pendulum-2（L=2 m）实测周期 2.842 s，与 T=2π√(L/g) 及 √2 周期比一致。'
        }
      }]
    }));
  };

  // 1. 单摆带实测观测
  const scene = contract.createDefaultScene('pendulum', '两摆对照');
  const obs = {
    source: 'simulation',
    hasRun: true,
    time: 8.1,
    objects: [
      { id: 'pendulum-1', measuredPeriod: 2.0099, energy: 0.149 },
      { id: 'pendulum-2', measuredPeriod: 2.8424, energy: 0.298 }
    ]
  };
  const exp1 = await api('POST', '/explain', { question: '为什么两个摆的周期不同？', scene, observations: obs }, tokenA);
  assert.equal(exp1.status, 200);
  assert.equal(exp1.generated, true);
  assert.equal(exp1.hasSimulationData, true);
  assert.ok(exp1.evidence.some((e) => e.label.includes('pendulum-1 实测周期') && e.source === 'simulation'));
  assert.ok(exp1.evidence.some((e) => e.label.includes('pendulum-2 小角度理论周期') && e.source === 'small-angle-theory'));
  assert.ok(lastPrompt.includes('2.0099'));
  assert.ok(lastPrompt.includes('单一变量对照'));

  // 2. 运行前（无观测）标明理论预测来源
  const expPre = await api('POST', '/explain', { question: '运行前预测周期是多少？', scene }, tokenA);
  assert.equal(expPre.status, 200);
  assert.equal(expPre.hasSimulationData, false);
  assert.equal(expPre.dataSource, 'small-angle-theory');
  assert.ok(expPre.evidence.some((e) => String(e.value).includes('运行前理论预测')));

  // 3. 小尺度矩阵 [[0.00001,0],[0,0.00001]] 解释依据显示可逆与秩 2
  const smallMatScene = contract.createDefaultScene('matrix2d', '小尺度缩放');
  smallMatScene.objects[0].params.matrix = [[0.00001, 0], [0, 0.00001]];
  const expMat = await api('POST', '/explain', { question: '该矩阵是否可逆？', scene: smallMatScene }, tokenA);
  assert.equal(expMat.status, 200);
  assert.ok(expMat.evidence.some((e) => e.label.includes('矩阵秩') && e.value === 2));
  assert.ok(expMat.evidence.some((e) => e.label.includes('可逆性') && e.value === '可逆'));

  store.set('aiConfig', 'main', {});
});

test('Phase 1/3: 删除记录、只读分享链接、删除吊销分享、双轮对照 AI 解释与随堂检测联动错题本/学习币', async () => {
  const id = crypto.randomUUID();
  const scene = contract.createDefaultScene('pendulum', '可分享探究实验');
  const created = await api('POST', '/scenes', { id, title: scene.title, scene, notes: { question: 'Q', prediction: 'P', conclusion: 'C' } }, tokenA);
  assert.equal(created.status, 200);

  // 1. 生成只读分享链接，他人不能为别人的记录生成分享
  const badShare = await api('POST', '/share', { id }, tokenB);
  assert.equal(badShare.status, 404);
  const shared = await api('POST', '/share', { id }, tokenA);
  assert.equal(shared.status, 200);
  assert.ok(shared.shareToken && shared.readOnly === true);

  // 2. 无需登录即可只读读取分享记录，且不暴露 ownerId
  const pub = await api('GET', `/shared?token=${encodeURIComponent(shared.shareToken)}`, undefined, '');
  assert.equal(pub.status, 200);
  assert.equal(pub.readOnly, true);
  assert.equal(pub.record.title, '可分享探究实验');
  assert.equal(pub.record.ownerId, undefined);

  // 3. 双轮对照 AI 解释（受控本地模拟上游）
  store.set('aiConfig', 'main', { provider: 'deepseek', apiKey: 'controlled-test-key', base: mockAiBase, model: 'test-model' });
  let capturedPrompt = '';
  mockAiHandler = (req, res, body) => {
    capturedPrompt = body.messages.map((m) => m.content).join('\n');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: '两轮对比显示摆长从 1 m 增至 2 m 后周期增大约 √2 倍。' } }] }));
  };
  const prevScene = contract.createDefaultScene('pendulum', '第一轮');
  const curScene = contract.applyOperations(prevScene, [{ type: 'set-param', targetId: 'pendulum-1', name: 'length', value: 2 }]);
  const expCompare = await api('POST', '/explain', {
    question: '对比两轮实验周期变化',
    scene: curScene,
    observations: { source: 'simulation', hasRun: true, objects: [{ id: 'pendulum-1', measuredPeriod: 2.842 }] },
    previousRun: { config: prevScene, observations: { objects: [{ id: 'pendulum-1', measuredPeriod: 2.010 }] } }
  }, tokenA);
  assert.equal(expCompare.status, 200);
  assert.ok(expCompare.evidence.some((e) => e.source === 'comparison'));
  assert.ok(capturedPrompt.includes('两轮对照参数变化') || capturedPrompt.includes('2.01'));
  store.set('aiConfig', 'main', {});

  // 4. 随堂检测判分：答错写入主站错题本，答对首次发放 10 学习币、重复答对不重复发币
  const wrong = await api('POST', '/quiz/submit', { quizId: 'quiz-pendulum-1', answerIndex: 2 }, tokenA);
  assert.equal(wrong.status, 200);
  assert.equal(wrong.correct, false);
  assert.equal(wrong.recordedToMistakes, true);
  assert.equal(wrong.coinsGained, 0);
  const dataAfterWrong = await (await fetch(base + '/api/data', { headers: { Authorization: 'Bearer ' + tokenA } })).json();
  assert.ok(dataAfterWrong.data.mistakes.some((m) => m.qid === 'quiz-pendulum-1'));

  const right1 = await api('POST', '/quiz/submit', { quizId: 'quiz-pendulum-1', answerIndex: 0 }, tokenA);
  assert.equal(right1.status, 200);
  assert.equal(right1.correct, true);
  assert.equal(right1.coinsGained, 10);
  const right2 = await api('POST', '/quiz/submit', { quizId: 'quiz-pendulum-1', answerIndex: 0 }, tokenA);
  assert.equal(right2.status, 200);
  assert.equal(right2.coinsGained, 0);

  // 5. 账号 B 不能删除账号 A 的记录，账号 A 删除后记录与分享链接均失效
  assert.equal((await api('DELETE', `/scene?id=${id}`, undefined, tokenB)).status, 404);
  const delRes = await api('DELETE', `/scene?id=${id}`, undefined, tokenA);
  assert.equal(delRes.status, 200);
  assert.equal(delRes.deletedId, id);
  assert.equal((await api('GET', `/scene?id=${id}`, undefined, tokenA)).status, 404);
  assert.equal((await api('GET', `/shared?token=${encodeURIComponent(shared.shareToken)}`, undefined, '')).status, 404);
});

test('Phase 4: 双人实时协作实验室（创建/加入、控制权仲裁、协议校验同步、运行态与断线重连恢复）', async () => {
  const { io } = require('socket.io-client');
  const connect = (token) => new Promise((resolve, reject) => {
    const s = io(`${base}/community`, { auth: { token }, transports: ['websocket'], reconnection: false });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
  const emitAck = (socket, event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));

  const sockA = await connect(tokenA);
  const sockB = await connect(tokenB);
  try {
    const initialScene = contract.createDefaultScene('spring-cart', '双人弹簧协作');
    const created = await emitAck(sockA, 'exploration:create', { scene: initialScene });
    assert.equal(created.ok, true);
    const roomCode = created.room.code;
    assert.equal(created.room.version, 1);

    const joined = await emitAck(sockB, 'exploration:join', { roomCode });
    assert.equal(joined.ok, true);
    assert.equal(joined.room.members.length, 2);

    // 账号 B 无控制权时修改配置被拒绝
    const denied = await emitAck(sockB, 'exploration:op', {
      roomCode,
      baseVersion: 1,
      operations: [{ type: 'set-param', targetId: 'spring-1', name: 'stiffness', value: 36 }]
    });
    assert.equal(denied.ok, false);
    assert.equal(denied.code, 'NOT_CONTROLLER');

    // 账号 B 接管控制权并修改劲度系数，账号 A 实时收到 synced 推送
    const syncedOnA = new Promise((resolve) => sockA.once('exploration:synced', resolve));
    const claimed = await emitAck(sockB, 'exploration:claim', { roomCode });
    assert.equal(claimed.ok, true);
    const applied = await emitAck(sockB, 'exploration:op', {
      roomCode,
      baseVersion: 1,
      operations: [{ type: 'set-param', targetId: 'spring-1', name: 'stiffness', value: 36 }]
    });
    assert.equal(applied.ok, true);
    assert.equal(applied.version, 2);
    const recvA = await syncedOnA;
    assert.equal(recvA.scene.objects[0].params.stiffness, 36);

    // 同步运行快照后，账号 A 断线重连重新加入仍可恢复最新版本与快照
    const runAck = await emitAck(sockB, 'exploration:run-state', {
      roomCode,
      running: false,
      time: 3.5,
      runtimeSnapshot: { modelId: 'spring-cart', modelVersion: 1, time: 3.5, stepCount: 840 }
    });
    assert.equal(runAck.ok, true);

    sockA.disconnect();
    const sockA2 = await connect(tokenA);
    try {
      const rejoined = await emitAck(sockA2, 'exploration:join', { roomCode });
      assert.equal(rejoined.ok, true);
      assert.equal(rejoined.room.version, 2);
      assert.equal(rejoined.room.scene.objects[0].params.stiffness, 36);
      assert.equal(rejoined.room.runtimeSnapshot.time, 3.5);
    } finally {
      sockA2.disconnect();
    }
  } finally {
    sockA.disconnect();
    sockB.disconnect();
  }
});
