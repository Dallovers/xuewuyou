import test from 'node:test';
import assert from 'node:assert/strict';
import { createServices, ApiError, UnavailableError, SessionChangedError, resolveApiBase, currentSessionKey } from '../src/services.js';
import { resolveModelUrl } from '../src/model-host.js';
import { createDefaultScene } from '../src/contract.js';

function setGlobals({ apiBase = 'https://api.example.com', token = 'test-token', path = '/xuewuyou/js/features/exploration/index.html' } = {}) {
  global.window = { WG_DEPLOY: apiBase ? { apiBase } : {}, WG_API: { getToken: () => token } };
  global.location = { pathname: path, origin: 'https://site.example.com' };
  const store = new Map();
  global.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key)
  };
  return store;
}

function mockFetch(handler) {
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return handler(String(url), options, calls.length);
  };
  return calls;
}

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

test('R2-API-01 使用部署配置地址并携带 Bearer token', async () => {
  setGlobals();
  const calls = mockFetch(() => jsonResponse({ ok: true, record: { id: 'r1', revision: 1 } }));
  const services = createServices({ onStatus() {} });
  assert.equal(resolveApiBase(), 'https://api.example.com/api/exploration');
  await services.saveRecord({ id: 'r1', scene: createDefaultScene('pendulum') });
  assert.equal(calls[0].url, 'https://api.example.com/api/exploration/scenes');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-token');
  services.dispose();
});

test('R2-API-02 子路径下未配置后端时仍使用同源根路径', () => {
  setGlobals({ apiBase: '', token: '' });
  assert.equal(resolveApiBase(), '/xuewuyou/api/exploration');
});

test('R2-API-03 已有记录使用 PUT 并携带 revision', async () => {
  setGlobals();
  const calls = mockFetch(() => jsonResponse({ ok: true, record: { id: 'r1', revision: 2 } }));
  const services = createServices({ onStatus() {} });
  const result = await services.updateRecord('r1', { revision: 1, scene: createDefaultScene('pendulum') });
  assert.equal(calls[0].url, 'https://api.example.com/api/exploration/scene?id=r1');
  assert.equal(calls[0].options.method, 'PUT');
  assert.equal(JSON.parse(calls[0].options.body).revision, 1);
  assert.equal(result.record.revision, 2);
  services.dispose();
});

test('R2-API-04 409 原样上抛，不伪装成本机保存', async () => {
  setGlobals();
  mockFetch(() => jsonResponse({ ok: false, code: 'CONFLICT', error: '版本冲突' }, 409));
  const services = createServices({ onStatus() {} });
  await assert.rejects(() => services.updateRecord('r1', { revision: 1 }), error => error instanceof ApiError && error.status === 409 && error.code === 'CONFLICT');
  assert.equal(services.listLocalRecords().length, 0);
  services.dispose();
});

test('R2-API-05 401 不降级为演示模式', async () => {
  setGlobals({ token: '' });
  mockFetch(() => jsonResponse({ ok: false, code: 'AUTH_REQUIRED', error: '未登录' }, 401));
  const services = createServices({ onStatus() {} });
  await assert.rejects(() => services.plan('重力改成3.71', createDefaultScene('pendulum')), error => error instanceof ApiError && error.status === 401);
  services.dispose();
});

test('R2-API-06 网络不可用时才使用演示模式', async () => {
  setGlobals();
  global.fetch = async () => { throw new TypeError('fetch failed'); };
  const services = createServices({ onStatus() {} });
  const result = await services.plan('重力改成3.71', createDefaultScene('pendulum'));
  assert.equal(result.source, 'preview');
  assert.equal(result.plan.operations[0].value, 3.71);
  services.dispose();
});

test('R2-API-07 超时归类为 UnavailableError', async () => {
  setGlobals();
  global.window.__XWY_API_TIMEOUT__ = 30;
  global.fetch = async (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  const services = createServices({ onStatus() {} });
  const result = await services.plan('重力改成3.71', createDefaultScene('pendulum'));
  assert.equal(result.source, 'preview');
  services.dispose();
});

test('R3-MODEL-01 模型地址以页面为基准，构建包与源码一致', () => {
  setGlobals();
  global.document = { baseURI: 'https://site.example.com/xuewuyou/js/features/exploration/index.html' };
  assert.equal(resolveModelUrl(), 'https://site.example.com/xuewuyou/js/features/exploration/models/index.mjs');
  global.window.__XWY_MODEL_URL__ = 'https://site.example.com/custom/models/index.mjs';
  assert.equal(resolveModelUrl(), 'https://site.example.com/custom/models/index.mjs');
  delete global.window.__XWY_MODEL_URL__;
});

test('R2-SESSION-01 账号 A 发起打开记录后切换至账号 B，延迟响应到达时必须丢弃', async () => {
  let activeToken = 'token-account-a';
  setGlobals({ token: activeToken });
  global.window.WG_API.getToken = () => activeToken;

  let releaseA;
  const responseGate = new Promise((resolve) => { releaseA = resolve; });
  global.fetch = async (url, options) => {
    await responseGate;
    return jsonResponse({
      ok: true,
      record: {
        id: 'rec-a',
        revision: 3,
        title: 'Account A Secret',
        scene: createDefaultScene('pendulum', 'Account A Secret'),
        notes: { question: '', prediction: '', conclusion: 'account-a-private' }
      }
    });
  };

  const services = createServices({ onStatus() {} });
  const pendingA = services.getRecord('rec-a');
  // 切换到账号 B
  activeToken = 'token-account-b';
  assert.notEqual(currentSessionKey(), 'https://api.example.com/api/exploration::token:token-account-a');
  // 放行账号 A 的延迟响应
  releaseA();

  await assert.rejects(
    () => pendingA,
    (error) => error instanceof SessionChangedError && error.code === 'SESSION_CHANGED'
  );
  services.dispose();
});

test('R2-SESSION-02 请求进行中退出登录，旧账号延迟响应必须丢弃且不回退本机', async () => {
  let activeToken = 'token-account-a';
  setGlobals({ token: activeToken });
  global.window.WG_API.getToken = () => activeToken;

  let releaseA;
  const gate = new Promise((resolve) => { releaseA = resolve; });
  global.fetch = async () => {
    await gate;
    return jsonResponse({ ok: true, record: { id: 'rec-a', revision: 1, scene: createDefaultScene('pendulum') } });
  };

  const services = createServices({ onStatus() {} });
  services.saveLocalRecord({ id: 'rec-a', scene: createDefaultScene('pendulum', 'Local Copy') });
  const pending = services.getRecord('rec-a');
  activeToken = '';
  releaseA();

  await assert.rejects(
    () => pending,
    (error) => error instanceof SessionChangedError && error.code === 'SESSION_CHANGED'
  );
  services.dispose();
});

test('R2-SESSION-03 账号切换后发起新请求会自动中止旧账号在途请求，且新账号请求正常成功', async () => {
  let activeToken = 'token-account-a';
  setGlobals({ token: activeToken });
  global.window.WG_API.getToken = () => activeToken;

  let abortedA = false;
  global.fetch = async (url, options) => {
    if (options.headers.Authorization === 'Bearer token-account-a') {
      return new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          abortedA = true;
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        });
      });
    }
    return jsonResponse({ ok: true, record: { id: 'rec-b', revision: 1, title: 'Account B Record', scene: createDefaultScene('pendulum', 'Account B Record') } });
  };

  const services = createServices({ onStatus() {} });
  const pendingA = services.getRecord('rec-a');
  activeToken = 'token-account-b';
  const resultB = await services.getRecord('rec-b');

  assert.equal(abortedA, true);
  assert.equal(resultB.record.id, 'rec-b');
  await assert.rejects(
    () => pendingA,
    (error) => error instanceof SessionChangedError && error.code === 'SESSION_CHANGED'
  );
  services.dispose();
});

test('R2-API-08 删除记录、分享、只读查看、随堂检测与双轮对照解释接口', async () => {
  setGlobals();
  const calls = mockFetch((url, options) => {
    if (options.method === 'DELETE') return jsonResponse({ ok: true, deletedId: 'r1' });
    if (url.endsWith('/share')) return jsonResponse({ ok: true, shareToken: 'tok12345', recordId: 'r1', sharePath: '/js/features/exploration/index.html?share=tok12345' });
    if (url.includes('/shared?token=')) return jsonResponse({ ok: true, readOnly: true, record: { id: 'r1', title: 'Shared' } });
    if (url.endsWith('/quiz/submit')) return jsonResponse({ ok: true, correct: true, coinsGained: 10, walletBalance: 10, answerKey: 'A', explanation: 'ok' });
    if (url.endsWith('/explain')) return jsonResponse({ ok: true, answer: '双轮分析', evidence: [], generated: true });
    return jsonResponse({ ok: true });
  });
  const services = createServices({ onStatus() {} });
  const del = await services.deleteRecord('r1');
  assert.equal(del.deletedId, 'r1');
  const share = await services.shareRecord('r1');
  assert.equal(share.shareToken, 'tok12345');
  const pub = await services.getSharedRecord('tok12345');
  assert.equal(pub.readOnly, true);
  const quiz = await services.submitQuiz('quiz-pendulum-1', 0);
  assert.equal(quiz.coinsGained, 10);
  const exp = await services.explain('对比两轮', createDefaultScene('pendulum'), { objects: [] }, { previousRun: { config: createDefaultScene('pendulum') } });
  assert.equal(exp.source, 'api');
  const expCall = calls.find(c => c.url.endsWith('/explain'));
  assert.ok(JSON.parse(expCall.options.body).previousRun);
  services.dispose();
});
