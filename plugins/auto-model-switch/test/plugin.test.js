'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createPlugin, firstText, safeLog } = require('../src/plugin');
const dec = require('../src/decider');
const rtr = require('../src/router');

// 真实环境形状（spec §7.2 P0）：options 恒被填充默认值；listModels 返回对象数组
const DEFAULT_SELECTION = { provider: 'deepseek-official', model: 'deepseek-v4-flash' };
const DEFAULT_OPTIONS = { provider: 'deepseek-official', model: 'deepseek-v4-flash' };

function makeCtx({ planActive = false, planModeAvailable = true, defaultSelection = DEFAULT_SELECTION, models = [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] } = {}) {
  const listeners = {};
  const preps = {};
  const ctx = {
    on(name, fn, prepend) { (listeners[name] ||= []).push(fn); if (prepend) (preps[name] ||= []).push(fn); },
    get(name) {
      if (name === 'planMode' && planModeAvailable) return { get: () => ({ active: planActive }) };
      if (name === 'agentDefaultModel') return { currentSelection: () => defaultSelection };
      if (name === 'llm') return { listModels: async () => models };
      return undefined;
    },
  };
  return { ctx, listeners, preps };
}

const deps = {
  decideMode: dec.decideMode,
  shouldJudge: dec.shouldJudge,
  foldPlanActive: dec.foldPlanActive,
  routeModel: rtr.routeModel,
  MODEL_BY_MODE: rtr.MODEL_BY_MODE,
  PROVIDER: rtr.PROVIDER,
};

function makeAgent({ options = DEFAULT_OPTIONS, headerConfig = undefined, scopedPlanMode = undefined, events = [] } = {}) {
  return {
    options,
    session: {
      requestHeader: () => (headerConfig ? { config: headerConfig } : undefined),
      events,
    },
    ctx: scopedPlanMode === undefined ? { get: () => undefined } : { get: (name) => (name === 'planMode' ? scopedPlanMode : undefined) },
  };
}

const userMsg = (text) => ({ content: [{ type: 'text', text }], source: { kind: 'user' } });
const toolMsg = (text) => ({ content: [{ type: 'text', text }], source: { kind: 'tool', callId: 'c1' } });

test('plugin: registers both waterfall listeners with request prepended', () => {
  const { ctx, listeners, preps } = makeCtx();
  const plugin = createPlugin(deps);
  plugin.apply(ctx);
  assert.equal(listeners['agent/pre-step'].length, 1);
  assert.equal(listeners['agent/request'].length, 1);
  assert.equal(preps['agent/request'].length, 1); // prepend registered
});

test('plugin: pre-step gates on step and source kind', async () => {
  const { ctx, listeners } = makeCtx({ planActive: false });
  const plugin = createPlugin(deps);
  plugin.apply(ctx);
  const agent = makeAgent();
  const step1 = listeners['agent/pre-step'][0];

  const out = await step1({ agent, messages: [toolMsg('检查边界条件')], step: 2, turn: 1, signal: undefined }, () => Promise.resolve({ kind: 'enter', messages: [] }));
  assert.deepEqual(out, { kind: 'enter', messages: [] });
  const out2 = await step1({ agent, messages: [userMsg('请实现用户登录模块')], step: 1, turn: 1, signal: undefined }, () => Promise.resolve({ kind: 'enter', messages: [] }));
  assert.deepEqual(out2, { kind: 'enter', messages: [] });
});

test('plugin: step 1 with tool-result first message does not judge', async () => {
  const { ctx, listeners } = makeCtx({ planActive: true });
  const plugin = createPlugin(deps);
  plugin.apply(ctx);
  const agent = makeAgent();
  const baseline = { ...DEFAULT_SELECTION };
  await listeners['agent/pre-step'][0]({ agent, messages: [toolMsg('输出设计方案')], step: 1, turn: 1, signal: undefined }, () => Promise.resolve({ kind: 'enter', messages: [] }));
  const config = await listeners['agent/request'][0]({ agent, step: 2, turn: 1, signal: undefined }, () => Promise.resolve(baseline));
  assert.equal(config.model, 'deepseek-v4-flash'); // not judged -> implement
});

test('plugin: request routes implement message to flash and records lastApplied', async () => {
  const { ctx, listeners } = makeCtx();
  const plugin = createPlugin(deps);
  plugin.apply(ctx);
  const agent = makeAgent();
  const baseline = { ...DEFAULT_SELECTION };

  await listeners['agent/pre-step'][0]({ agent, messages: [userMsg('请实现用户登录模块')], step: 1, turn: 1, signal: undefined }, () => Promise.resolve({ kind: 'enter', messages: [] }));
  const config = await listeners['agent/request'][0]({ agent, step: 2, turn: 1, signal: undefined }, () => Promise.resolve(baseline));
  assert.equal(config.provider, 'deepseek-official');
  assert.equal(config.model, 'deepseek-v4-flash');
});

test('plugin: design message routes to pro (plan active via scoped ctx)', async () => {
  const { ctx, listeners } = makeCtx();
  const plugin = createPlugin(deps);
  plugin.apply(ctx);
  const agent = makeAgent({ scopedPlanMode: { get: () => ({ active: true }) } });
  const baseline = { ...DEFAULT_SELECTION };

  await listeners['agent/pre-step'][0]({ agent, messages: [userMsg('输出设计方案')], step: 1, turn: 1, signal: undefined }, () => Promise.resolve({ kind: 'enter', messages: [] }));
  const config = await listeners['agent/request'][0]({ agent, step: 2, turn: 1, signal: undefined }, () => Promise.resolve(baseline));
  assert.equal(config.model, 'deepseek-v4-pro');
});

test('plugin: plan signal falls back to folded session events', async () => {
  const { ctx, listeners } = makeCtx();
  const plugin = createPlugin(deps);
  plugin.apply(ctx);
  const agent = makeAgent({ events: [{ type: 'plan/mode', data: { active: true } }] });
  const baseline = { ...DEFAULT_SELECTION };

  await listeners['agent/pre-step'][0]({ agent, messages: [userMsg('输出设计方案')], step: 1, turn: 1, signal: undefined }, () => Promise.resolve({ kind: 'enter', messages: [] }));
  const config = await listeners['agent/request'][0]({ agent, step: 2, turn: 1, signal: undefined }, () => Promise.resolve(baseline));
  assert.equal(config.model, 'deepseek-v4-pro');
});

test('plugin: scoped planMode pending wins over active (pending ?? active)', async () => {
  const { ctx, listeners } = makeCtx();
  const plugin = createPlugin(deps);
  plugin.apply(ctx);
  const baseline = { ...DEFAULT_SELECTION };

  // { active: false, pending: true } → planActive=true → design (pro)，即便消息含 implement 关键词
  const agentPending = makeAgent({ scopedPlanMode: { get: () => ({ active: false, pending: true }) } });
  await listeners['agent/pre-step'][0]({ agent: agentPending, messages: [userMsg('请实现用户登录模块')], step: 1, turn: 1, signal: undefined }, () => Promise.resolve({ kind: 'enter', messages: [] }));
  const configPending = await listeners['agent/request'][0]({ agent: agentPending, step: 2, turn: 1, signal: undefined }, () => Promise.resolve({ ...baseline }));
  assert.equal(configPending.model, 'deepseek-v4-pro');

  // { active: true, pending: false } → pending 已定义即优先 → planActive=false → implement (flash)
  const agentActive = makeAgent({ scopedPlanMode: { get: () => ({ active: true, pending: false }) } });
  await listeners['agent/pre-step'][0]({ agent: agentActive, messages: [userMsg('请实现用户登录模块')], step: 1, turn: 1, signal: undefined }, () => Promise.resolve({ kind: 'enter', messages: [] }));
  const configActive = await listeners['agent/request'][0]({ agent: agentActive, step: 2, turn: 1, signal: undefined }, () => Promise.resolve({ ...baseline }));
  assert.equal(configActive.model, 'deepseek-v4-flash');
});

test('plugin: official-installModelSelection-style outer listener does not clobber (prepend chain)', async () => {
  const { ctx, listeners } = makeCtx();
  const plugin = createPlugin(deps);
  plugin.apply(ctx);
  const agent = makeAgent();
  const baseline = { ...DEFAULT_SELECTION };

  await listeners['agent/pre-step'][0]({ agent, messages: [userMsg('输出设计方案')], step: 1, turn: 1, signal: undefined }, () => Promise.resolve({ kind: 'enter', messages: [] }));
  // 官方监听在 next() 链中无条件覆盖（模拟内层官方监听：其返回值会被插件外层结果取代）
  const officialInner = async (_payload, next) => {
    const resolved = await next();
    return { ...resolved, provider: 'deepseek-official', model: 'deepseek-v4-flash' }; // 官方想钉在 flash
  };
  const config = await listeners['agent/request'][0]({ agent, step: 2, turn: 1, signal: undefined }, async () => officialInner({}, () => Promise.resolve(baseline)));
  assert.equal(config.model, 'deepseek-v4-pro'); // 插件（外层）胜出
});

test('plugin: explicit agent options (workflow pin) yield permanently', async () => {
  const { ctx, listeners } = makeCtx();
  const plugin = createPlugin(deps);
  plugin.apply(ctx);
  const agent = makeAgent({ options: { provider: 'deepseek-official', model: 'deepseek-v4-pro' }, scopedPlanMode: { get: () => ({ active: true }) } });
  const baseline = { ...DEFAULT_SELECTION };

  await listeners['agent/pre-step'][0]({ agent, messages: [userMsg('输出设计方案')], step: 1, turn: 1, signal: undefined }, () => Promise.resolve({ kind: 'enter', messages: [] }));
  const config = await listeners['agent/request'][0]({ agent, step: 2, turn: 1, signal: undefined }, () => Promise.resolve(baseline));
  assert.deepEqual(config, baseline);
});

test('plugin: decider exception is contained, mode kept', async () => {
  const { ctx, listeners } = makeCtx();
  const plugin = createPlugin({ ...deps, decideMode: () => { throw new Error('boom'); } });
  plugin.apply(ctx);
  const agent = makeAgent();
  const baseline = { ...DEFAULT_SELECTION };

  const out = await listeners['agent/pre-step'][0]({ agent, messages: [userMsg('输出设计方案')], step: 1, turn: 1, signal: undefined }, () => Promise.resolve({ kind: 'enter', messages: [] }));
  assert.deepEqual(out, { kind: 'enter', messages: [] });
  const config = await listeners['agent/request'][0]({ agent, step: 2, turn: 1, signal: undefined }, () => Promise.resolve(baseline));
  assert.equal(config.model, 'deepseek-v4-flash'); // mode stayed implement
});

test('plugin: router exception returns baseline; next() exception propagates', async () => {
  const { ctx, listeners } = makeCtx();
  const plugin = createPlugin({ ...deps, routeModel: () => { throw new Error('boom'); } });
  plugin.apply(ctx);
  const agent = makeAgent();
  const baseline = { ...DEFAULT_SELECTION };

  const config = await listeners['agent/request'][0]({ agent, step: 2, turn: 1, signal: undefined }, () => Promise.resolve(baseline));
  assert.deepEqual(config, baseline);

  // next() 抛异常：自然传播，插件不重试
  const plugin2 = createPlugin(deps);
  const { ctx: ctx2, listeners: listeners2 } = makeCtx();
  plugin2.apply(ctx2);
  await assert.rejects(
    listeners2['agent/request'][0]({ agent, step: 2, turn: 1, signal: undefined }, () => { throw new Error('chain-down'); }),
    /chain-down/
  );
});

test('plugin: per-agent state is isolated (WeakMap)', async () => {
  const { ctx, listeners } = makeCtx();
  const plugin = createPlugin(deps);
  plugin.apply(ctx);
  const agentA = makeAgent({ scopedPlanMode: { get: () => ({ active: true }) } });
  const agentB = makeAgent();
  const baseline = { ...DEFAULT_SELECTION };

  await listeners['agent/pre-step'][0]({ agent: agentA, messages: [userMsg('输出设计方案')], step: 1, turn: 1, signal: undefined }, () => Promise.resolve({ kind: 'enter', messages: [] }));
  await listeners['agent/request'][0]({ agent: agentA, step: 2, turn: 1, signal: undefined }, () => Promise.resolve(baseline));
  const configB = await listeners['agent/request'][0]({ agent: agentB, step: 2, turn: 1, signal: undefined }, () => Promise.resolve(baseline));
  assert.equal(configB.model, 'deepseek-v4-flash');
});

test('plugin: lastApplied initializes from session requestHeader on resume', async () => {
  const { ctx, listeners } = makeCtx();
  const plugin = createPlugin(deps);
  plugin.apply(ctx);
  const agent = makeAgent({ headerConfig: { provider: 'deepseek-official', model: 'deepseek-v4-pro' } });
  const baseline = { provider: 'deepseek-official', model: 'deepseek-v4-pro' };

  await listeners['agent/pre-step'][0]({ agent, messages: [userMsg('请实现用户登录模块')], step: 1, turn: 1, signal: undefined }, () => Promise.resolve({ kind: 'enter', messages: [] }));
  const config = await listeners['agent/request'][0]({ agent, step: 2, turn: 1, signal: undefined }, () => Promise.resolve(baseline));
  assert.equal(config.model, 'deepseek-v4-flash'); // auto switching survives resume
});

test('plugin: load-time catalog check downgrades missing targets (object-array models)', async () => {
  const warnings = [];
  const { ctx } = makeCtx({ models: [{ id: 'deepseek-v4-flash' }] });
  const plugin = createPlugin({ ...deps, safeLog: (msg) => warnings.push(String(msg)) });
  plugin.apply(ctx);
  await new Promise((r) => setImmediate(r));
  assert.ok(warnings.length >= 1);
  assert.match(String(warnings[0]), /deepseek-v4-pro/);
});

test('plugin: catalog check with string-array models (wrong shape) does not crash', async () => {
  const { ctx } = makeCtx({ models: ['deepseek-v4-flash', 'deepseek-v4-pro'] });
  const plugin = createPlugin(deps);
  plugin.apply(ctx); // must not throw
  await new Promise((r) => setImmediate(r));
});

test('safeLog: never throws, tolerates broken console', () => {
  safeLog('hello'); // no throw
  const realWarn = console.warn;
  console.warn = () => { throw new Error('console broken'); };
  try { safeLog('boom'); } finally { console.warn = realWarn; }
});

test('firstText: extracts first text block', () => {
  assert.equal(firstText(userMsg('hello')), 'hello');
  assert.equal(firstText({ content: [] }), '');
  assert.equal(firstText(undefined), '');
});
