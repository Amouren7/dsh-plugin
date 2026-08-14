'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { routeModel, isExplicitRoute, MODEL_BY_MODE, PROVIDER } = require('../src/router');

const base = { provider: 'deepseek-official', model: 'deepseek-v4-flash' };
const defSel = { provider: 'deepseek-official', model: 'deepseek-v4-flash' };
const last = { provider: 'deepseek-official', model: 'deepseek-v4-flash' };

test('isExplicitRoute: options equal to default is NOT explicit (system-filled)', () => {
  assert.equal(isExplicitRoute({ provider: 'deepseek-official', model: 'deepseek-v4-flash' }, defSel), false);
});

test('isExplicitRoute: options differing from default IS explicit', () => {
  assert.equal(isExplicitRoute({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }, defSel), true);
  assert.equal(isExplicitRoute({ provider: 'pi-ai', model: 'deepseek-v4-flash' }, defSel), true);
  assert.equal(isExplicitRoute({ provider: 'deepseek-official' }, defSel), false); // only provider declared, equals default provider
  assert.equal(isExplicitRoute({ model: 'deepseek-v4-pro' }, defSel), true); // model differs
});

test('isExplicitRoute: no declaration is not explicit; missing default with declaration is conservative', () => {
  assert.equal(isExplicitRoute(undefined, defSel), false);
  assert.equal(isExplicitRoute({}, defSel), false);
  assert.equal(isExplicitRoute({ provider: 'deepseek-official', model: 'deepseek-v4-flash' }, undefined), true);
  assert.equal(isExplicitRoute(undefined, undefined), false);
});

test('routeModel: explicitRoute yields (branch 1)', () => {
  const r = routeModel({ baseline: base, defaultSelection: defSel, lastApplied: last, agentOptions: { provider: 'deepseek-official', model: 'deepseek-v4-pro' }, mode: 'design' });
  assert.equal(r.applied, false);
  assert.deepEqual(r.config, base);
});

test('routeModel: system-filled options equal to default do NOT yield (branch 2a)', () => {
  const r = routeModel({ baseline: base, defaultSelection: defSel, lastApplied: undefined, agentOptions: { provider: 'deepseek-official', model: 'deepseek-v4-flash' }, mode: 'design' });
  assert.equal(r.applied, true);
  assert.equal(r.config.provider, PROVIDER);
  assert.equal(r.config.model, MODEL_BY_MODE.design);
});

test('routeModel: baseline equals lastApplied -> apply mapping (branch 2b)', () => {
  const r = routeModel({ baseline: base, defaultSelection: undefined, lastApplied: last, agentOptions: undefined, mode: 'review' });
  assert.equal(r.applied, true);
  assert.equal(r.config.model, MODEL_BY_MODE.review);
});

test('routeModel: unknown baseline (UI picked) yields (branch 3)', () => {
  const picked = { provider: 'deepseek-official', model: 'deepseek-v4-pro' };
  const r = routeModel({ baseline: picked, defaultSelection: defSel, lastApplied: last, agentOptions: undefined, mode: 'implement' });
  assert.equal(r.applied, false);
  assert.deepEqual(r.config, picked);
});

test('routeModel: provider mismatch means not default/self', () => {
  const otherProvider = { provider: 'pi-ai', model: 'deepseek-v4-flash' };
  const r = routeModel({ baseline: otherProvider, defaultSelection: defSel, lastApplied: last, agentOptions: undefined, mode: 'implement' });
  assert.equal(r.applied, false);
});

test('routeModel: strips inherited reasoningEffort when applying, keeps maxTokens', () => {
  const withEffort = { ...base, reasoningEffort: 'high', maxTokens: 2048 };
  const r = routeModel({ baseline: withEffort, defaultSelection: defSel, lastApplied: undefined, agentOptions: undefined, mode: 'implement' });
  assert.equal(r.applied, true);
  assert.equal(r.config.model, MODEL_BY_MODE.implement);
  assert.equal(r.config.reasoningEffort, undefined);
  assert.equal(r.config.maxTokens, 2048);
});

test('routeModel: unknown mode falls back to implement (defensive)', () => {
  const r = routeModel({ baseline: base, defaultSelection: defSel, lastApplied: undefined, agentOptions: undefined, mode: 'unknown' });
  assert.equal(r.applied, true);
  assert.equal(r.config.model, MODEL_BY_MODE.implement);
});

test('routeModel: mode mapping table is exact', () => {
  assert.deepEqual(MODEL_BY_MODE, { design: 'deepseek-v4-pro', review: 'deepseek-v4-pro', implement: 'deepseek-v4-flash' });
});
