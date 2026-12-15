'use strict';

/**
 * 学无忧 · 自主探究后端模块（A02 / A03 / A04 / A05）
 * 接口：
 *   GET  /api/exploration/scenes
 *   POST /api/exploration/scenes
 *   GET  /api/exploration/scene?id=UUID
 *   PUT  /api/exploration/scene?id=UUID
 *   POST /api/exploration/plan
 *   POST /api/exploration/explain
 */

const crypto = require('node:crypto');
const contract = require('../../shared/exploration-contract.cjs');
const wardrobe = require('../campus/wardrobe');
const skinCatalog = require('../campus/skin-catalog.json');

const SHARES_BUCKET_KEY = '__shares__';
const MAX_SAVE_MB = 2;
const MAX_AI_BODY_MB = 2;
const MAX_MESSAGE_LEN = 2000;
const MAX_RECORDS_PER_USER = 200;

function canonicalStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalStringify).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalStringify(value[k])).join(',') + '}';
}

function hashPayload(payload) {
  return crypto.createHash('sha256').update(canonicalStringify(payload)).digest('hex');
}

function extractJsonObject(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch { /* 继续尝试提取代码块或大括号区间 */ }
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch { /* ignore */ }
  }
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { return JSON.parse(text.slice(first, last + 1)); } catch { /* ignore */ }
  }
  return null;
}

function buildPlanSystemPrompt() {
  return [
    '你是「学无忧」自主探究工作区的实验配置规划助手。',
    '你只能输出一个合法的 JSON 对象，不要输出多余说明或 Markdown 以外的闲聊。',
    '当前支持五种模型：',
    '1) pendulum（单摆）：objects 1-4，kind="pendulum"，position=[-5..5]^3，params 含 length(0.1~3 m), mass(0.1~5 kg), theta0(-π/3~π/3 rad，角度需转弧度), omega0(-10~10), damping(0~1)；environment={"gravity": 0.5~20}。',
    '2) matrix2d（二维矩阵变换）：objects 1-4，kind="matrix2d"，params 含 matrix(2x2，元素 -5~5), vectors(1~4个二维向量，元素 -5~5)；environment={}。',
    '3) spring-cart（弹簧振子）：objects 1-4，kind="spring-cart"，params 含 mass(0.1~10 kg), stiffness(0.5~100 N/m), damping(0~5), x0(-2~2 m), v0(-10~10 m/s)；environment={}。',
    '4) surface-integral（二元曲面与二重积分）：objects 1-4，kind="surface-integral"，params 含 fnId("paraboloid"|"saddle"|"gaussian"|"wave"), xMin/xMax(-3~3且xMin<xMax), yMin/yMax(-3~3且yMin<yMax), gridN(4~24整数)；environment={}。',
    '5) sorting（排序算法可视化）：objects 1-4，kind="sorting"，params 含 algorithm("bubble"|"insertion"|"selection"|"quick"), values(3~16个[-100,100]有限数)；environment={}。',
    'measurement={"duration": 1~30, "sampleHz": 1~120}。',
    '支持三种返回格式之一：',
    '- 创建/切换场景：{"kind":"replace","scene":{...完整 SceneDescription(schemaVersion:1,modelVersion:1)...},"summary":"简明中文摘要","assumptions":["默认假设..."]}',
    '- 修改当前场景：{"kind":"patch","operations":[...],"summary":"简明中文摘要","assumptions":[...]}',
    '  允许的操作：set-param({type,targetId,name,value})、set-environment({type,name,value})、set-position({type,targetId,position})、add-object({type,object})、remove-object({type,targetId})，最多 16 条。',
    '- 超出范围或请求未支持的模型：',
    '  {"kind":"reject","code":"OUT_OF_RANGE"或"UNSUPPORTED_MODEL","error":"清晰的中文说明与允许范围/支持范围","suggestion":"可执行建议"}'
  ].join('\n');
}

function buildExplainSystemPrompt() {
  return [
    '你是「学无忧」自主探究工作区的科学解释助教。',
    '请严格依据提供的真实场景配置、模型公式条件、精确计算证据和仿真观测数据来回答用户问题。',
    '要求：',
    '1. 必须引用实际对象 ID、参数数值（带单位）与观测/理论结果，严禁编造未出现的数值。',
    '2. 明确区分「仿真观测（simulation）」、「小角度理论预测（T=2π√(L/g)）」和「线性代数精确计算（det、rank、M·v）」。',
    '3. 若尚未运行实验，必须说明当前为运行前理论预测。',
    '4. 若对比对象同时改变了多个变量，明确提醒控制变量原则；若对比质量与周期，说明小角度无阻尼单摆周期与质量无关，但机械能与质量成正比。',
    '5. 回答简洁清晰，中文输出。'
  ].join('\n');
}

function publicSummary(rec) {
  return {
    id: rec.id,
    title: rec.title,
    modelId: rec.scene.modelId,
    modelVersion: rec.scene.modelVersion,
    objectCount: rec.scene.objects.length,
    revision: rec.revision,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    savedAt: rec.savedAt,
    notes: rec.notes
  };
}

function publicRecord(rec) {
  return {
    id: rec.id,
    ownerId: rec.ownerId,
    revision: rec.revision,
    title: rec.title,
    scene: rec.scene,
    runtimeSnapshot: rec.runtimeSnapshot ?? null,
    runtimeSeries: rec.runtimeSeries ?? [],
    runtimeSnapshots: rec.runtimeSnapshots ?? [],
    observations: rec.observations ?? null,
    notes: rec.notes,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    savedAt: rec.savedAt
  };
}

module.exports = function registerExploration({ route, authUser, sendJson, readBody, store, getAiConfig, providers }) {
  const limits = new Map();

  function errorResponse(res, status, code, error, extra = {}) {
    sendJson(res, status, { ok: false, code, error, ...extra });
  }

  function checkRateLimit(uid, endpoint, maxPerMinute) {
    const key = `${uid}:${endpoint}`;
    const now = Date.now();
    const hits = (limits.get(key) || []).filter((t) => now - t < 60000);
    if (hits.length >= maxPerMinute) return false;
    hits.push(now);
    limits.set(key, hits);
    if (limits.size > 2000) {
      for (const [k, v] of limits) {
        if (!v.length || now - v[v.length - 1] > 60000) limits.delete(k);
      }
    }
    return true;
  }

  function getUserBucket(uid) {
    const raw = store.get('exploration', uid);
    if (raw && typeof raw === 'object' && raw.records && typeof raw.records === 'object') {
      return contract.cloneJson(raw);
    }
    return { records: {} };
  }

  function saveUserBucket(uid, bucket) {
    store.set('exploration', uid, bucket);
  }

  async function parseJsonBody(req, limitMB) {
    const limit = limitMB * 1024 * 1024;
    const hardStop = limit * 4;
    const contentLength = Number(req.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength > limit) {
      throw Object.assign(new Error(`请求体超过 ${limitMB} MB 上限`), { statusCode: 413, code: 'PAYLOAD_TOO_LARGE' });
    }
    const raw = await new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      let exceeded = false;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > limit) {
          exceeded = true;
          chunks.length = 0;
          if (size > hardStop) {
            reject(Object.assign(new Error(`请求体超过 ${limitMB} MB 上限`), { statusCode: 413, code: 'PAYLOAD_TOO_LARGE' }));
            req.destroy();
          }
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (exceeded) {
          reject(Object.assign(new Error(`请求体超过 ${limitMB} MB 上限`), { statusCode: 413, code: 'PAYLOAD_TOO_LARGE' }));
          return;
        }
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
      req.on('error', () => {
        reject(Object.assign(new Error('读取请求体失败'), { statusCode: 400, code: 'INVALID_BODY' }));
      });
    });
    if (!raw || !raw.trim()) return {};
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw Object.assign(new Error('请求体不是合法的 JSON'), { statusCode: 400, code: 'INVALID_JSON' });
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw Object.assign(new Error('请求体必须是 JSON 对象'), { statusCode: 400, code: 'INVALID_BODY' });
    }
    return parsed;
  }

  function getQueryId(req) {
    const id = new URL(req.url, 'http://localhost').searchParams.get('id');
    if (typeof id !== 'string' || !contract.UUID_RE.test(id)) {
      throw Object.assign(new Error('请提供合法的记录 UUID（id 查询参数）'), {
        statusCode: 400,
        code: 'INVALID_ID',
        field: 'id'
      });
    }
    return id;
  }

  function validateAuxField(value, field, allowArray) {
    if (value === undefined || value === null) return null;
    if (allowArray) {
      if (!Array.isArray(value)) {
        throw new contract.ContractError(field, 'INVALID_PAYLOAD', `${field} 必须是数组`);
      }
      return contract.cloneJson(value);
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new contract.ContractError(field, 'INVALID_PAYLOAD', `${field} 必须是对象`);
    }
    return contract.cloneJson(value);
  }

  function ownRoute(method, endpoint, handler, maxPerMinute = 120) {
    route(method, endpoint, async (req, res) => {
      const user = authUser(req);
      if (!user) {
        return errorResponse(res, 401, 'AUTH_REQUIRED', '请先登录云端账号');
      }
      if (!checkRateLimit(user.id, endpoint, maxPerMinute)) {
        return errorResponse(res, 429, 'RATE_LIMITED', '请求过于频繁，请稍后再试');
      }
      try {
        await handler(req, res, user);
      } catch (err) {
        if (err instanceof contract.ContractError) {
          return errorResponse(res, 400, err.code, err.message, { field: err.field });
        }
        if (err && err.statusCode) {
          return errorResponse(res, err.statusCode, err.code || 'REQUEST_ERROR', err.message, err.field ? { field: err.field } : {});
        }
        return errorResponse(res, 500, 'INTERNAL_ERROR', '自主探究接口处理失败，请稍后重试');
      }
    });
  }

  async function callUpstreamChat({ messages, temperature = 0.2, maxTokens = 1200 }) {
    const cfg = getAiConfig();
    if (!cfg || !cfg.apiKey) {
      throw Object.assign(
        new Error('服务端未配置 AI 模型密钥（AI_API_KEY），请配置后重试；手动编辑与计算模型仍可正常使用'),
        { statusCode: 503, code: 'AI_NOT_CONFIGURED' }
      );
    }
    const providerInfo = (providers && providers[cfg.provider]) || (providers && providers.zhipu) || { base: '', model: '' };
    const base = String(cfg.base || providerInfo.base || '').replace(/\/$/, '');
    const model = cfg.model || providerInfo.model;
    if (!base || !model) {
      throw Object.assign(
        new Error('服务端 AI 模型地址或模型名称配置不完整'),
        { statusCode: 503, code: 'AI_NOT_CONFIGURED' }
      );
    }

    const timeoutMs = Math.max(100, Number(process.env.EXPLORATION_AI_TIMEOUT_MS) || 45000);
    let upstream;
    try {
      upstream = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`
        },
        body: JSON.stringify({
          model,
          messages,
          temperature,
          max_tokens: maxTokens,
          stream: false
        })
      });
    } catch (err) {
      if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw Object.assign(new Error('AI 模型响应超时，请稍后重试；当前场景保持不变'), {
          statusCode: 504,
          code: 'AI_TIMEOUT'
        });
      }
      throw Object.assign(new Error(`AI 上游服务连接失败：${err && err.message ? err.message : '网络异常'}`), {
        statusCode: 502,
        code: 'AI_UPSTREAM_ERROR'
      });
    }

    let data = null;
    try {
      data = await upstream.json();
    } catch {
      throw Object.assign(new Error('AI 上游返回非 JSON 内容'), {
        statusCode: 502,
        code: 'AI_INVALID_OUTPUT'
      });
    }

    if (!upstream.ok) {
      const msg = (data && data.error && data.error.message) || `HTTP ${upstream.status}`;
      throw Object.assign(new Error(`AI 上游返回错误：${msg}`), {
        statusCode: 502,
        code: 'AI_UPSTREAM_ERROR'
      });
    }

    const content = data && data.choices && data.choices[0] && data.choices[0].message
      ? String(data.choices[0].message.content || '').trim()
      : '';
    if (!content) {
      throw Object.assign(new Error('AI 上游未返回有效内容'), {
        statusCode: 502,
        code: 'AI_INVALID_OUTPUT'
      });
    }
    return { content, provider: cfg.provider, model };
  }

  /* ===== A02: 场景列表 ===== */
  ownRoute('GET', '/api/exploration/scenes', (req, res, user) => {
    const bucket = getUserBucket(user.id);
    const scenes = Object.values(bucket.records)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map(publicSummary);
    sendJson(res, 200, { ok: true, scenes });
  });

  /* ===== A02: 创建场景（前端生成 UUID，支持幂等重试与冲突 409） ===== */
  ownRoute('POST', '/api/exploration/scenes', async (req, res, user) => {
    const body = await parseJsonBody(req, MAX_SAVE_MB);
    if (typeof body.id !== 'string' || !contract.UUID_RE.test(body.id)) {
      return errorResponse(res, 400, 'INVALID_ID', '创建记录必须提供合法的 UUID 格式 id', { field: 'id' });
    }
    const validatedScene = contract.validateScene(body.scene);
    const validatedNotes = contract.validateNotes(body.notes);
    const runtimeSnapshot = validateAuxField(body.runtimeSnapshot, 'runtimeSnapshot', false);
    const runtimeSeries = validateAuxField(body.runtimeSeries, 'runtimeSeries', true) || [];
    const runtimeSnapshots = validateAuxField(body.runtimeSnapshots, 'runtimeSnapshots', true) || [];
    const observations = validateAuxField(body.observations, 'observations', false);
    const title = typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().slice(0, contract.MAX_TITLE_LENGTH)
      : validatedScene.title;
    validatedScene.title = title;

    const hashInput = {
      title,
      scene: validatedScene,
      runtimeSnapshot,
      runtimeSeries,
      runtimeSnapshots,
      observations,
      notes: validatedNotes
    };
    const payloadHash = hashPayload(hashInput);
    const bucket = getUserBucket(user.id);
    const existing = Object.prototype.hasOwnProperty.call(bucket.records, body.id) ? bucket.records[body.id] : null;

    if (existing) {
      if (existing.payloadHash === payloadHash) {
        return sendJson(res, 200, { ok: true, replayed: true, record: publicRecord(existing) });
      }
      return errorResponse(res, 409, 'CONFLICT', '该记录 ID 已存在且内容不同，请使用更新接口或创建新记录', {
        field: 'id',
        currentRevision: existing.revision
      });
    }

    if (Object.keys(bucket.records).length >= MAX_RECORDS_PER_USER) {
      return errorResponse(res, 400, 'RECORD_LIMIT_EXCEEDED', `单账号最多保存 ${MAX_RECORDS_PER_USER} 条探究记录`);
    }

    const now = Date.now();
    const record = {
      id: body.id,
      ownerId: user.id,
      revision: 1,
      title,
      scene: validatedScene,
      runtimeSnapshot,
      runtimeSeries,
      runtimeSnapshots,
      observations,
      notes: validatedNotes,
      payloadHash,
      createdAt: now,
      updatedAt: now,
      savedAt: new Date(now).toISOString()
    };
    bucket.records[record.id] = record;
    saveUserBucket(user.id, bucket);
    sendJson(res, 200, { ok: true, replayed: false, record: publicRecord(record) });
  });

  /* ===== A02: 读取单条场景（账号隔离，他人记录返回 404） ===== */
  ownRoute('GET', '/api/exploration/scene', (req, res, user) => {
    const id = getQueryId(req);
    const bucket = getUserBucket(user.id);
    const rec = Object.prototype.hasOwnProperty.call(bucket.records, id) ? bucket.records[id] : null;
    if (!rec) {
      return errorResponse(res, 404, 'NOT_FOUND', '探究记录不存在');
    }
    sendJson(res, 200, { ok: true, record: publicRecord(rec) });
  });

  /* ===== A02: 更新单条场景（乐观锁 revision 校验，冲突返回 409） ===== */
  ownRoute('PUT', '/api/exploration/scene', async (req, res, user) => {
    const id = getQueryId(req);
    const body = await parseJsonBody(req, MAX_SAVE_MB);
    const bucket = getUserBucket(user.id);
    const existing = Object.prototype.hasOwnProperty.call(bucket.records, id) ? bucket.records[id] : null;
    if (!existing) {
      return errorResponse(res, 404, 'NOT_FOUND', '探究记录不存在');
    }
    if (!Number.isInteger(body.revision) || body.revision < 1) {
      return errorResponse(res, 400, 'INVALID_REVISION', '更新记录必须提供合法的正整数 revision', { field: 'revision' });
    }
    if (body.revision !== existing.revision) {
      return errorResponse(res, 409, 'CONFLICT', `云端记录版本已更新（当前修订 ${existing.revision}），请先同步最新版本号后再保存`, {
        field: 'revision',
        currentRevision: existing.revision
      });
    }

    const validatedScene = contract.validateScene(body.scene);
    const validatedNotes = contract.validateNotes(body.notes);
    const runtimeSnapshot = validateAuxField(body.runtimeSnapshot, 'runtimeSnapshot', false);
    const runtimeSeries = validateAuxField(body.runtimeSeries, 'runtimeSeries', true) || [];
    const runtimeSnapshots = validateAuxField(body.runtimeSnapshots, 'runtimeSnapshots', true) || [];
    const observations = validateAuxField(body.observations, 'observations', false);
    const title = typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().slice(0, contract.MAX_TITLE_LENGTH)
      : validatedScene.title;
    validatedScene.title = title;

    const now = Date.now();
    const updated = {
      ...existing,
      revision: existing.revision + 1,
      title,
      scene: validatedScene,
      runtimeSnapshot,
      runtimeSeries,
      runtimeSnapshots,
      observations,
      notes: validatedNotes,
      payloadHash: hashPayload({
        title,
        scene: validatedScene,
        runtimeSnapshot,
        runtimeSeries,
        runtimeSnapshots,
        observations,
        notes: validatedNotes
      }),
      updatedAt: now,
      savedAt: new Date(now).toISOString()
    };
    bucket.records[id] = updated;
    saveUserBucket(user.id, bucket);
    sendJson(res, 200, { ok: true, record: publicRecord(updated) });
  });

  /* ===== Phase 1: 删除单条记录（仅所有者可删，同时吊销关联分享链接） ===== */
  ownRoute('DELETE', '/api/exploration/scene', (req, res, user) => {
    const id = getQueryId(req);
    const bucket = getUserBucket(user.id);
    if (!Object.prototype.hasOwnProperty.call(bucket.records, id)) {
      return errorResponse(res, 404, 'NOT_FOUND', '探究记录不存在');
    }
    delete bucket.records[id];
    saveUserBucket(user.id, bucket);

    const shares = contract.cloneJson(store.get('exploration', SHARES_BUCKET_KEY, {}));
    let sharesDirty = false;
    for (const [token, info] of Object.entries(shares)) {
      if (info && info.ownerId === user.id && info.recordId === id) {
        delete shares[token];
        sharesDirty = true;
      }
    }
    if (sharesDirty) store.set('exploration', SHARES_BUCKET_KEY, shares);
    sendJson(res, 200, { ok: true, deletedId: id });
  });

  /* ===== Phase 1: 生成只读分享链接（仅所有者可创建） ===== */
  ownRoute('POST', '/api/exploration/share', async (req, res, user) => {
    const body = await parseJsonBody(req, 1);
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!contract.UUID_RE.test(id)) {
      return errorResponse(res, 400, 'INVALID_ID', '请提供合法的记录 UUID', { field: 'id' });
    }
    const bucket = getUserBucket(user.id);
    if (!Object.prototype.hasOwnProperty.call(bucket.records, id)) {
      return errorResponse(res, 404, 'NOT_FOUND', '探究记录不存在');
    }

    const shares = contract.cloneJson(store.get('exploration', SHARES_BUCKET_KEY, {}));
    let shareToken = null;
    for (const [token, info] of Object.entries(shares)) {
      if (info && info.ownerId === user.id && info.recordId === id) {
        shareToken = token;
        break;
      }
    }
    if (!shareToken) {
      shareToken = crypto.randomBytes(12).toString('base64url');
      shares[shareToken] = {
        ownerId: user.id,
        recordId: id,
        ownerNick: user.nick || user.username || '同学',
        sharedAt: new Date().toISOString()
      };
      store.set('exploration', SHARES_BUCKET_KEY, shares);
    }
    sendJson(res, 200, {
      ok: true,
      shareToken,
      recordId: id,
      readOnly: true,
      sharePath: `/js/features/exploration/index.html?share=${encodeURIComponent(shareToken)}`
    });
  });

  /* ===== Phase 1: 公开只读查看分享记录（无需登录，不暴露他人隐私字段） ===== */
  route('GET', '/api/exploration/shared', (req, res) => {
    const token = new URL(req.url, 'http://localhost').searchParams.get('token') || '';
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) {
      return errorResponse(res, 400, 'INVALID_SHARE_TOKEN', '分享链接参数无效', { field: 'token' });
    }
    const shares = store.get('exploration', SHARES_BUCKET_KEY, {});
    const info = Object.prototype.hasOwnProperty.call(shares, token) ? shares[token] : null;
    if (!info) {
      return errorResponse(res, 404, 'NOT_FOUND', '分享链接不存在或已失效');
    }
    const ownerBucket = store.get('exploration', info.ownerId, {});
    const rec = ownerBucket && ownerBucket.records && Object.prototype.hasOwnProperty.call(ownerBucket.records, info.recordId)
      ? ownerBucket.records[info.recordId]
      : null;
    if (!rec) {
      return errorResponse(res, 404, 'NOT_FOUND', '原记录已被删除，分享链接已失效');
    }
    sendJson(res, 200, {
      ok: true,
      shared: true,
      readOnly: true,
      record: {
        id: rec.id,
        title: rec.title,
        revision: rec.revision,
        scene: rec.scene,
        runtimeSnapshot: rec.runtimeSnapshot ?? null,
        runtimeSeries: rec.runtimeSeries ?? [],
        runtimeSnapshots: rec.runtimeSnapshots ?? [],
        observations: rec.observations ?? null,
        notes: rec.notes,
        ownerNick: info.ownerNick,
        sharedAt: info.sharedAt,
        savedAt: rec.savedAt
      }
    });
  });

  /* ===== Phase 3: 随堂客观检测题权威判分（联动主站答题记录、错题本与学习币） ===== */
  ownRoute('POST', '/api/exploration/quiz/submit', async (req, res, user) => {
    const body = await parseJsonBody(req, 1);
    const quizId = typeof body.quizId === 'string' ? body.quizId.trim() : '';
    const quiz = Object.prototype.hasOwnProperty.call(contract.LESSON_QUIZZES, quizId)
      ? contract.LESSON_QUIZZES[quizId]
      : null;
    if (!quiz) {
      return errorResponse(res, 404, 'QUIZ_NOT_FOUND', '未找到对应的随堂检测题', { field: 'quizId' });
    }
    const answerIndex = Number(body.answerIndex);
    if (!Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex >= quiz.options.length) {
      return errorResponse(res, 400, 'INVALID_ANSWER', '请选择合法的选项序号（0–3）', { field: 'answerIndex' });
    }

    const correct = answerIndex === quiz.answerIndex;
    const chosenKey = ['A', 'B', 'C', 'D'][answerIndex] || String(answerIndex);
    const now = Date.now();

    // 1. 写入账号主站学习记录（answers + 错题自动进 mistakes，供错题本与 FSRS 复习使用）
    const userDataRec = contract.cloneJson(store.get('userData', user.id) || { payload: {}, updatedAt: 0 });
    const payload = userDataRec.payload && typeof userDataRec.payload === 'object' ? userDataRec.payload : {};
    const answers = Array.isArray(payload.answers) ? payload.answers : [];
    answers.push({
      qid: quizId,
      topic: quiz.topic,
      ok: correct,
      chosen: chosenKey,
      correctAns: quiz.answerKey,
      timeMs: now,
      source: 'exploration-quiz'
    });
    payload.answers = answers.slice(-5000);

    let recordedToMistakes = false;
    if (!correct) {
      const mistakes = Array.isArray(payload.mistakes) ? payload.mistakes : [];
      const existingIdx = mistakes.findIndex((m) => String(m.qid) === quizId);
      if (existingIdx >= 0) {
        mistakes[existingIdx].wrongCount = (mistakes[existingIdx].wrongCount || 1) + 1;
        mistakes[existingIdx].lastAt = now;
        mistakes[existingIdx].markedWeak = true;
      } else {
        mistakes.unshift({
          qid: quizId,
          topic: quiz.topic,
          question: quiz.question,
          correctAns: quiz.answerKey,
          answer: quiz.answerKey,
          explanation: quiz.explanation,
          wrongCount: 1,
          lastAt: now,
          markedWeak: true,
          source: 'exploration-quiz'
        });
      }
      payload.mistakes = mistakes.slice(0, 500);
      recordedToMistakes = true;
    }
    store.set('userData', user.id, { payload, updatedAt: now });

    // 2. 答对时按现有每日 200 学习币规则发放一次 10 币奖励（按北京时间每日每题一次）
    let coinsGained = 0;
    const w = contract.cloneJson(wardrobe.wallet(store, user.id));
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(now));
    if (w.day !== day) { w.day = day; w.rewarded = []; }
    if (correct && !w.rewarded.includes(quizId) && w.rewarded.length * skinCatalog.rewardPerQuestion < skinCatalog.dailyRewardLimit) {
      coinsGained = skinCatalog.rewardPerQuestion;
      w.rewarded.push(quizId);
      w.balance += coinsGained;
      w.earned += coinsGained;
      store.set('wardrobe', user.id, w);
    }

    // 3. 记录到自主探究用户桶中便于展示完成状态
    const bucket = getUserBucket(user.id);
    if (!bucket.quizHistory || typeof bucket.quizHistory !== 'object') bucket.quizHistory = {};
    bucket.quizHistory[quizId] = {
      correct,
      chosenKey,
      answerKey: quiz.answerKey,
      updatedAt: now
    };
    saveUserBucket(user.id, bucket);

    sendJson(res, 200, {
      ok: true,
      quizId,
      lessonId: quiz.lessonId,
      correct,
      chosenKey,
      answerIndex: quiz.answerIndex,
      answerKey: quiz.answerKey,
      explanation: quiz.explanation,
      recordedToMistakes,
      coinsGained,
      walletBalance: w.balance
    });
  });

  /* ===== A03: 自然语言规划（创建或连续修改） ===== */
  ownRoute('POST', '/api/exploration/plan', async (req, res) => {
    const body = await parseJsonBody(req, MAX_AI_BODY_MB);
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message || message.length > MAX_MESSAGE_LEN) {
      return errorResponse(res, 400, 'INVALID_MESSAGE', `指令 message 必须为 1–${MAX_MESSAGE_LEN} 字符的非空文本`, { field: 'message' });
    }
    const currentScene = body.scene !== undefined && body.scene !== null ? contract.validateScene(body.scene) : null;

    const userContent = currentScene
      ? `用户指令：${message}\n\n当前场景配置：\n${JSON.stringify(currentScene)}`
      : `用户指令：${message}\n\n当前无已有场景，请根据需要返回 replace 计划。`;

    const ai = await callUpstreamChat({
      messages: [
        { role: 'system', content: buildPlanSystemPrompt() },
        { role: 'user', content: userContent }
      ],
      temperature: 0.1,
      maxTokens: 1200
    });

    const parsed = extractJsonObject(ai.content);
    if (!parsed || typeof parsed !== 'object') {
      return errorResponse(res, 502, 'AI_INVALID_OUTPUT', 'AI 返回的计划不是合法 JSON，当前场景保持不变');
    }

    if (parsed.kind === 'reject') {
      return errorResponse(
        res,
        400,
        typeof parsed.code === 'string' && parsed.code ? parsed.code : 'PLAN_REJECTED',
        typeof parsed.error === 'string' && parsed.error.trim() ? parsed.error.trim() : '当前请求超出支持范围，已保留现有场景',
        parsed.suggestion ? { suggestion: String(parsed.suggestion) } : {}
      );
    }

    const plan = contract.validatePlan(parsed, currentScene);
    sendJson(res, 200, {
      ok: true,
      plan,
      generated: true,
      provider: ai.provider,
      model: ai.model
    });
  }, 30);

  /* ===== A04: 基于真实配置、观测数据与可选两轮对照的 AI 解释 ===== */
  ownRoute('POST', '/api/exploration/explain', async (req, res) => {
    const body = await parseJsonBody(req, MAX_AI_BODY_MB);
    const question = typeof body.question === 'string' && body.question.trim()
      ? body.question.trim().slice(0, MAX_MESSAGE_LEN)
      : '请结合当前配置、理论公式与观测数据解释实验结果。';
    const validatedScene = contract.validateScene(body.scene);
    const observations = validateAuxField(body.observations, 'observations', false);
    const previousRun = validateAuxField(body.previousRun, 'previousRun', false);
    const { evidence, notes, hasSimulationData } = contract.buildEvidence(validatedScene, observations, previousRun);

    const userPrompt = [
      `用户问题：${question}`,
      `当前场景配置：${JSON.stringify(validatedScene)}`,
      `已验证的数值与公式依据：${JSON.stringify(evidence)}`,
      notes.length ? `模型诊断提示：${notes.join(' ')}` : '',
      previousRun ? `上一轮对照实验数据：${JSON.stringify(previousRun)}` : '',
      observations ? `前端上报观测摘要：${JSON.stringify(observations)}` : '当前无前端运行观测数据，请明确按理论预测作答。'
    ].filter(Boolean).join('\n\n');

    const ai = await callUpstreamChat({
      messages: [
        { role: 'system', content: buildExplainSystemPrompt() },
        { role: 'user', content: userPrompt }
      ],
      temperature: 0.3,
      maxTokens: 900
    });

    sendJson(res, 200, {
      ok: true,
      answer: ai.content,
      evidence,
      generated: true,
      hasSimulationData,
      dataSource: hasSimulationData ? 'simulation' : (validatedScene.modelId === 'matrix2d' ? 'linear-algebra-exact' : 'small-angle-theory'),
      provider: ai.provider,
      model: ai.model
    });
  }, 30);

  return { contract };
};
