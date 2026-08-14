'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { decideMode, shouldJudge, foldPlanActive, KEYWORDS } = require('../src/decider');

test('decideMode: plan active forces design', () => {
  assert.equal(decideMode({ text: '随便写点什么', planActive: true }), 'design');
});

test('decideMode: review keywords win', () => {
  assert.equal(decideMode({ text: '复查测试，检查边界条件', planActive: false }), 'review');
  assert.equal(decideMode({ text: 'Review the code', planActive: false }), 'review');
  assert.equal(decideMode({ text: '验证登录功能', planActive: false }), 'review');
});

test('decideMode: implement verbs win over design nouns', () => {
  assert.equal(decideMode({ text: '按上面的设计写代码', planActive: false }), 'implement');
  assert.equal(decideMode({ text: '根据方案实现用户模块', planActive: false }), 'implement');
  assert.equal(decideMode({ text: '请实现用户登录模块', planActive: false }), 'implement');
});

test('decideMode: reference-to-design without implement verb goes implement', () => {
  assert.equal(decideMode({ text: '按上面的方案输出', planActive: false }), 'implement');
  assert.equal(decideMode({ text: '根据设计文档照做', planActive: false }), 'implement');
});

test('decideMode: bare 测试 belongs to implement group', () => {
  assert.equal(decideMode({ text: '测试边界条件', planActive: false }), 'implement');
});

test('decideMode: doc-product phrases are design', () => {
  assert.equal(decideMode({ text: '写设计文档', planActive: false }), 'design');
  assert.equal(decideMode({ text: '输出方案文档', planActive: false }), 'design');
});

test('decideMode: design intent words are design', () => {
  assert.equal(decideMode({ text: '设计一个用户登录模块', planActive: false }), 'design');
});

test('decideMode: default is implement; empty/undefined text is implement without throwing', () => {
  assert.equal(decideMode({ text: '帮我看看这个文件', planActive: false }), 'implement');
  assert.equal(decideMode({ text: '', planActive: false }), 'implement');
  assert.doesNotThrow(() => decideMode({ text: undefined, planActive: false }));
  assert.equal(decideMode({ text: undefined, planActive: false }), 'implement');
});

test('decideMode: matching is case-insensitive', () => {
  assert.equal(decideMode({ text: 'REVIEW THIS', planActive: false }), 'review');
});

test('shouldJudge: only step 1 with a real user message', () => {
  assert.equal(shouldJudge({ step: 1, firstMessageIsUser: true }), true);
  assert.equal(shouldJudge({ step: 2, firstMessageIsUser: true }), false);
  assert.equal(shouldJudge({ step: 1, firstMessageIsUser: false }), false);
  assert.equal(shouldJudge({ step: 3, firstMessageIsUser: false }), false);
});

test('foldPlanActive: last plan/mode event wins; missing data ignored', () => {
  assert.equal(foldPlanActive([]), false);
  assert.equal(foldPlanActive([{ type: 'plan/mode', data: { active: true } }]), true);
  assert.equal(foldPlanActive([{ type: 'plan/mode', data: { active: true } }, { type: 'plan/mode', data: { active: false } }]), false);
  assert.equal(foldPlanActive([{ type: 'plan/mode', data: { active: true } }, { type: 'other', data: {} }]), true);
  assert.equal(foldPlanActive([{ type: 'plan/mode', data: { active: true } }, { type: 'plan/mode' }]), true); // missing data keeps last known
  assert.equal(foldPlanActive(undefined), false);
  assert.equal(foldPlanActive([{ type: 'plan/mode', data: { active: false } }]), false);
});

test('KEYWORDS: tables are non-empty and disjoint from bare 写', () => {
  assert.ok(KEYWORDS.review.length > 0 && KEYWORDS.implement.length > 0 && KEYWORDS.design.length > 0);
  assert.ok(!KEYWORDS.implement.includes('写'));
});
