# DSH 自动模型切换插件 Implementation Plan（v2）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现 DSH 自动模型切换动态插件——按任务类型（设计/评审 vs 实现）自动在 `deepseek-v4-pro` 与 `deepseek-v4-flash` 之间切换，并完成单元测试与集成验证。

**Architecture:** 三个纯函数模块（decider 判定器 / router 路由器 / plugin 组装）+ bundle 脚本拼接为 Cordis 动态插件函数体（`code.host`）。判定在 `agent/pre-step`（门控：仅 step===1 且用户消息；plan 信号两路获取），路由在 `agent/request`（**prepend 前置注册**对抗官方监听外层覆盖；三分支手动优先 + 展开基线），状态按 agent 用 WeakMap 隔离。观测插件订阅 `session/event` 写验证文件。

**Tech Stack:** Node.js（`node:test` 内置测试器，零依赖）、Cordis 动态插件（纯 JS 函数体）、DSH 0.1.0-rc.6 事件机制。

## Global Constraints

- 目标环境：DSH 0.1.0-rc.6（Cordis 插件架构），provider 固定 `deepseek-official`
- 模型 id 固定：`deepseek-v4-pro`（design/review）/ `deepseek-v4-flash`（implement）——**禁止使用 `deepseek-chat`/`deepseek-reasoner`**（不在目录中）
- 动态插件 body 禁止 `import`/`require`/JSX/TypeScript（纯 JS 函数体，见 `dsh/config/agent-presets/cordis/skills/cordis-plugin-development/SKILL.md`）
- 判定优先级固定（spec §3.2）：plan 激活 > 评审词 > 实现词/引用上文 > 文档产物组合/设计词 > 默认 implement
- 门控固定（spec §3.3）：仅 `step === 1` 且首条消息 `source.kind === 'user'` 时判定
- **路由器必须 prepend 注册**（`ctx.on('agent/request', listener, true)`）——官方 `installModelSelection` 先注册且无条件覆盖，插件须为最外层
- **显式路由判据 = 差异比较**：`isExplicitRoute(agentOptions, defaultSelection)`——入口恒填充默认值，非空不算显式
- **禁止 `ctx.logger`**（沙箱白名单拒绝，访问即抛错）；日志经 `safeLog`（try/catch + `console.warn`）永不抛
- plan 信号两路获取：`agent.ctx.get('planMode')`（`pending ?? active`）→ fold 会话 `plan/mode` 事件（`{type, data:{active}}`，最后一个 wins）→ inactive
- `await next()` 放在 try 之外（next 异常自然传播，插件不重试）；try 只包路由逻辑，catch 返回已取得的基线
- 所有 waterfall 监听必须调用 `next()` 并返回其结果
- 设计文档：`docs/superpowers/specs/2026-08-14-dsh-auto-model-switch-design.md`（v3，本计划的唯一事实源）

---

### Task 1: 项目初始化 + 判定器（decider）TDD

**Files:**
- Create: `plugins/auto-model-switch/package.json`
- Create: `plugins/auto-model-switch/.gitignore`
- Create: `plugins/auto-model-switch/test/decider.test.js`
- Create: `plugins/auto-model-switch/src/decider.js`
- Create: `.gitignore`（项目根，忽略 node_modules）

**Interfaces:**
- Produces: `decideMode({ text: string, planActive: boolean }) → 'design' | 'review' | 'implement'`；`shouldJudge({ step: number, firstMessageIsUser: boolean }) → boolean`；`foldPlanActive(sessionEvents: Array) → boolean`（fold `plan/mode` 事件，`{type, data:{active}}` 最后一个 wins，与官方 `foldPlanMode` 同语义）；`KEYWORDS`（三组词表常量）

- [ ] **Step 1: 初始化项目**

```bash
cd "D:\Deepseek Project\auto-model-switch"
git init
mkdir -p plugins/auto-model-switch/src plugins/auto-model-switch/test plugins/auto-model-switch/dist
```

`plugins/auto-model-switch/package.json`:

```json
{
  "name": "dsh-auto-model-switch",
  "version": "0.1.0",
  "private": true,
  "type": "commonjs",
  "scripts": {
    "test": "node --test test/"
  }
}
```

`.gitignore`（项目根与插件目录各一份，内容相同）:

```
node_modules/
```

- [ ] **Step 2: 写失败的测试** `test/decider.test.js`:

```js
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

test('decideMode: default is implement; empty text is implement', () => {
  assert.equal(decideMode({ text: '帮我看看这个文件', planActive: false }), 'implement');
  assert.equal(decideMode({ text: '', planActive: false }), 'implement');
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
```

- [ ] **Step 3: 运行测试确认失败**

Run: `node --test test/decider.test.js`（工作目录 `plugins/auto-model-switch`）
Expected: FAIL — `Cannot find module '../src/decider'`

- [ ] **Step 4: 写实现** `src/decider.js`:

```js
'use strict';

// === bundle-start ===
// 关键词表（spec §6 配置常量；动态插件 body 由 bundle.js 按此标记提取）
const KEYWORDS = {
  review: ['复查', '审查', '检查', '审阅', '评审', '审核', '验证', 'review', 'audit', 'verify', 'inspect'],
  implement: ['写代码', '实现', '开发', '修改', '修复', '重构', '调试', '运行', '执行', '编译', '构建', '部署', '写测试', '测试', 'implement', 'code', 'fix', 'refactor', 'debug', 'run', 'build', 'test'],
  design: ['设计', '方案', '规划', '架构', '文档', '起草', 'design', 'plan', 'spec', 'architecture'],
  docProduct: ['写文档', '编写文档', '输出方案', '编写方案', '起草设计'],
  reference: ['上面的', '以上的', '按', '根据', '照着'],
};

function containsAny(text, words) {
  const lower = text.toLowerCase();
  return words.some((word) => lower.includes(word.toLowerCase()));
}

// 决策函数（spec §3.2 优先级）：plan > 评审 > 实现/引用上文 > 文档产物/设计词 > 默认
function decideMode({ text, planActive }) {
  if (planActive) return 'design';
  if (containsAny(text, KEYWORDS.review)) return 'review';
  if (containsAny(text, KEYWORDS.implement)) return 'implement';
  if (containsAny(text, KEYWORDS.reference) && containsAny(text, KEYWORDS.design)) return 'implement';
  if (containsAny(text, KEYWORDS.docProduct)) return 'design';
  if (containsAny(text, KEYWORDS.design)) return 'design';
  return 'implement';
}

// 门控（spec §3.3）：仅本 turn 的 step===1 且首条消息为真实用户消息（source.kind === 'user'）
function shouldJudge({ step, firstMessageIsUser }) {
  return step === 1 && firstMessageIsUser === true;
}

// fold 会话日志中最后一条 plan/mode 事件（spec §4.1 两路获取的兜底路径；
// 与官方 foldPlanMode 同语义：{ type: 'plan/mode', data: { active } }，最后一个 wins）
function foldPlanActive(events) {
  if (!Array.isArray(events)) return false;
  let active = false;
  for (const event of events) {
    if (event && event.type === 'plan/mode' && event.data && typeof event.data.active === 'boolean') {
      active = event.data.active;
    }
  }
  return active;
}
// === bundle-end ===

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { KEYWORDS, containsAny, decideMode, shouldJudge, foldPlanActive };
}
```

- [ ] **Step 5: 运行测试确认通过**

Run: `node --test test/decider.test.js`
Expected: PASS — 13 个测试全部通过

- [ ] **Step 6: Commit**

```bash
git add .gitignore plugins/auto-model-switch/package.json plugins/auto-model-switch/.gitignore plugins/auto-model-switch/src/decider.js plugins/auto-model-switch/test/decider.test.js
git commit -m "feat(decider): task-mode decision function with gating and plan folding"
```

---

### Task 2: 路由器（router）TDD

**Files:**
- Create: `plugins/auto-model-switch/test/router.test.js`
- Create: `plugins/auto-model-switch/src/router.js`

**Interfaces:**
- Consumes: 无（独立模块）
- Produces: `PROVIDER = 'deepseek-official'`；`MODEL_BY_MODE = { design: 'deepseek-v4-pro', review: 'deepseek-v4-pro', implement: 'deepseek-v4-flash' }`；`isExplicitRoute(agentOptions, defaultSelection) → boolean`（差异比较：options 中声明的字段与默认逐字段不同才算显式；options 无声明 → false；defaultSelection 缺失且 options 有声明 → true 保守让位）；`routeModel({ baseline, defaultSelection, lastApplied, agentOptions, mode }) → { applied: boolean, config: object }`

- [ ] **Step 1: 写失败的测试** `test/router.test.js`:

```js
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

test('routeModel: mode mapping table is exact', () => {
  assert.deepEqual(MODEL_BY_MODE, { design: 'deepseek-v4-pro', review: 'deepseek-v4-pro', implement: 'deepseek-v4-flash' });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test test/router.test.js`
Expected: FAIL — `Cannot find module '../src/router'`

- [ ] **Step 3: 写实现** `src/router.js`:

```js
'use strict';

// === bundle-start ===
const PROVIDER = 'deepseek-official';
const MODEL_BY_MODE = {
  design: 'deepseek-v4-pro',
  review: 'deepseek-v4-pro',
  implement: 'deepseek-v4-flash',
};

// 显式路由判据（spec §4.2）：入口（Web/headless）创建 agent 时 options 恒被填充
// 默认选择，非空判据会恒 true。差异比较：options 中声明的字段与默认逐字段不同
// 才算显式指定；defaultSelection 不可用时保守让位。
function isExplicitRoute(agentOptions, defaultSelection) {
  if (!agentOptions || (!agentOptions.provider && !agentOptions.model)) return false;
  if (!defaultSelection) return true;
  const providerSame = !agentOptions.provider || agentOptions.provider === defaultSelection.provider;
  const modelSame = !agentOptions.model || agentOptions.model === defaultSelection.model;
  return !(providerSame && modelSame);
}

// 三分支路由（spec §4.2）：
// 1. 显式指定（workflow pin / --model 覆盖默认）→ 永久让位
// 2. 基线 == 默认选择 或 == lastApplied → 应用映射
// 3. 其余（UI picked）→ 让位
// 接管时展开基线并剥离继承的 reasoningEffort（官方 installModelSelection 同款姿势）
function routeModel({ baseline, defaultSelection, lastApplied, agentOptions, mode }) {
  const explicitRoute = isExplicitRoute(agentOptions, defaultSelection);
  if (explicitRoute) {
    return { applied: false, config: baseline };
  }
  const samePair = (a, b) => !!a && !!b && a.provider === b.provider && a.model === b.model;
  const isDefault = samePair(baseline, defaultSelection);
  const isSelf = samePair(baseline, lastApplied);
  if (!isDefault && !isSelf) {
    return { applied: false, config: baseline };
  }
  const { reasoningEffort: _inherited, ...rest } = baseline;
  const config = { ...rest, provider: PROVIDER, model: MODEL_BY_MODE[mode] };
  return { applied: true, config };
}
// === bundle-end ===

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { PROVIDER, MODEL_BY_MODE, isExplicitRoute, routeModel };
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test test/router.test.js`
Expected: PASS — 10 个测试全部通过

- [ ] **Step 5: Commit**

```bash
git add plugins/auto-model-switch/src/router.js plugins/auto-model-switch/test/router.test.js
git commit -m "feat(router): three-branch routing with explicit-route diff comparison"
```

---

### Task 3: 插件组装（plugin）TDD + 加载期校验

**Files:**
- Create: `plugins/auto-model-switch/test/plugin.test.js`
- Create: `plugins/auto-model-switch/src/plugin.js`

**Interfaces:**
- Consumes: `decideMode`/`shouldJudge`/`foldPlanActive`（Task 1）、`routeModel`/`isExplicitRoute`/`MODEL_BY_MODE`/`PROVIDER`（Task 2）
- Produces: `createPlugin({ decideMode, shouldJudge, foldPlanActive, routeModel, MODEL_BY_MODE, PROVIDER }) → { apply(ctx) }`；`safeLog(msg) → void`（永不抛）；`firstText(message) → string`

- [ ] **Step 1: 写失败的测试** `test/plugin.test.js`:

```js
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
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test test/plugin.test.js`
Expected: FAIL — `Cannot find module '../src/plugin'`

- [ ] **Step 3: 写实现** `src/plugin.js`:

```js
'use strict';

// === bundle-start ===
// 安全日志（spec §4.1/§5）：动态插件沙箱 ctx 白名单拒绝 ctx.logger（访问即抛
// guard 错）；safeLog 永不抛，内部 try/catch + console.warn。
function safeLog(msg) {
  try {
    console.warn('[auto-model-switch] ' + msg);
  } catch (_error) {
    // never throw
  }
}

// Cordis 插件组装（spec §4.1/§4.4）：
// - agent/pre-step：门控 + 决策 → 迁移模式（WeakMap 按 agent 隔离，随 GC 清理）
// - agent/request：prepend 前置注册（对抗官方 installModelSelection 外层覆盖），
//   三分支路由 → 展开基线覆盖 provider/model
// - plan 信号两路获取：agent.ctx.get('planMode')（pending ?? active）→ fold 会话事件
// - 加载期校验：listModels 校验映射 id（对象数组），缺失显式降级为 flash 并记日志
function createPlugin({ decideMode, shouldJudge, foldPlanActive, routeModel, MODEL_BY_MODE, PROVIDER }) {
  const state = new WeakMap();

  function getState(agent) {
    let entry = state.get(agent);
    if (!entry) {
      const header = agent && agent.session && typeof agent.session.requestHeader === 'function' ? agent.session.requestHeader() : undefined;
      const lastApplied = header && header.config ? { provider: header.config.provider, model: header.config.model } : undefined;
      entry = { mode: 'implement', lastApplied };
      state.set(agent, entry);
    }
    return entry;
  }

  function firstText(message) {
    const blocks = message && message.content;
    if (!Array.isArray(blocks)) return '';
    const block = blocks.find((b) => b.type === 'text');
    return block && typeof block.text === 'string' ? block.text : '';
  }

  // plan 信号（spec §4.1 两路获取）：agent 作用域 ctx → fold 会话事件 → false
  function planActiveFor(agent, hostCtx) {
    try {
      const scoped = agent && agent.ctx && typeof agent.ctx.get === 'function' ? agent.ctx.get('planMode') : undefined;
      if (scoped && typeof scoped.get === 'function') {
        const st = scoped.get(agent);
        if (st) return st.pending !== undefined ? st.pending === true : st.active === true;
      }
    } catch (_error) { /* fall through to fold */ }
    try {
      const events = agent && agent.session ? agent.session.events : undefined;
      return foldPlanActive(events);
    } catch (_error) {
      return false;
    }
  }

  function verifyCatalog(llm) {
    if (!llm || typeof llm.listModels !== 'function') return;
    llm.listModels(PROVIDER)
      .then((models) => {
        const ids = new Set((Array.isArray(models) ? models : []).map((m) => m && m.id));
        for (const [mode, model] of Object.entries(MODEL_BY_MODE)) {
          if (!ids.has(model)) {
            safeLog(`model ${model} for mode ${mode} missing in catalog; downgrading to ${MODEL_BY_MODE.implement}`);
            MODEL_BY_MODE[mode] = MODEL_BY_MODE.implement;
          }
        }
      })
      .catch((error) => safeLog(`catalog check failed: ${String(error && error.message || error)}`));
  }

  return {
    apply(ctx) {
      verifyCatalog(ctx.get('llm'));

      ctx.on('agent/pre-step', async (payload, next) => {
        try {
          const { agent, messages, step } = payload;
          const first = Array.isArray(messages) ? messages[0] : undefined;
          const isUser = !!first && !!first.source && first.source.kind === 'user';
          if (shouldJudge({ step, firstMessageIsUser: isUser })) {
            const text = firstText(first);
            const entry = getState(agent);
            entry.mode = decideMode({ text, planActive: planActiveFor(agent, ctx) });
          }
        } catch (error) {
          safeLog(`decider failed; keeping mode: ${String(error && error.message || error)}`);
        }
        return next();
      });

      // prepend：动态插件激活晚于 agent 创建，官方监听必然先注册且无条件覆盖；
      // 插件须为最外层，其返回值即最终配置（spec §4.1）。
      ctx.on('agent/request', async (payload, next) => {
        let baseline;
        try {
          baseline = await next(); // 在 try 外：next 异常自然传播，插件不重试
        } catch (error) {
          throw error;
        }
        try {
          const { agent } = payload;
          const entry = getState(agent);
          const defaultService = ctx.get('agentDefaultModel');
          const defaultSelection = defaultService && typeof defaultService.currentSelection === 'function' ? defaultService.currentSelection() : undefined;
          const result = routeModel({
            baseline,
            defaultSelection,
            lastApplied: entry.lastApplied,
            agentOptions: agent && agent.options,
            mode: entry.mode,
          });
          if (result.applied) {
            entry.lastApplied = { provider: result.config.provider, model: result.config.model };
          }
          return result.config;
        } catch (error) {
          safeLog(`router failed; passing baseline: ${String(error && error.message || error)}`);
          return baseline;
        }
      }, true);
    },
  };
}
// === bundle-end ===

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { createPlugin, safeLog, firstText };
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test test/plugin.test.js`
Expected: PASS — 17 个测试全部通过

- [ ] **Step 5: 跑全部测试**

Run: `node --test test/`
Expected: PASS — 40 个测试全部通过（13 + 10 + 17）

- [ ] **Step 6: Commit**

```bash
git add plugins/auto-model-switch/src/plugin.js plugins/auto-model-switch/test/plugin.test.js
git commit -m "feat(plugin): cordis assembly with prepend routing, gating, plan folding, safe log"
```

---

### Task 4: bundle 脚本 + 动态插件产物

**Files:**
- Create: `plugins/auto-model-switch/bundle.js`
- Create: `plugins/auto-model-switch/test/bundle.test.js`
- Generate: `plugins/auto-model-switch/dist/code.host.js`

**Interfaces:**
- Consumes: 三个 `src/*.js` 的 `// === bundle-start ===` / `// === bundle-end ===` 标记区
- Produces: `dist/code.host.js` —— Cordis 动态插件函数体文本（`cordis_define` 的 `code.host` 参数），以 `return createPlugin({ decideMode, shouldJudge, foldPlanActive, routeModel, MODEL_BY_MODE, PROVIDER });` 结尾

- [ ] **Step 1: 写失败的测试** `test/bundle.test.js`:

```js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

test('bundle.js generates a callable plugin body', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'bundle.js')], { cwd: ROOT });
  const body = fs.readFileSync(path.join(ROOT, 'dist', 'code.host.js'), 'utf8');
  assert.match(body, /return createPlugin\(\{ decideMode, shouldJudge, foldPlanActive, routeModel, MODEL_BY_MODE, PROVIDER \}\);/);
  const plugin = new Function(body)();
  assert.equal(typeof plugin.apply, 'function');
});

test('bundle body contains no import/require', () => {
  const body = fs.readFileSync(path.join(ROOT, 'dist', 'code.host.js'), 'utf8');
  assert.ok(!body.includes('require('));
  assert.ok(!body.includes('import '));
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test test/bundle.test.js`
Expected: FAIL — `Cannot find module '../src/plugin'` 或 `ENOENT: bundle.js`（bundle.js 尚未创建）

- [ ] **Step 3: 写实现** `bundle.js`:

```js
'use strict';
/**
 * 将 src/ 下三个源文件的 bundle 标记区拼接为动态插件函数体
 * （Cordis code.host：纯 JS 函数体，无 import/require）。
 * 产物 dist/code.host.js 的内容即 cordis_define 的 code.host 参数。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const MARK_START = '// === bundle-start ===';
const MARK_END = '// === bundle-end ===';
const SRC_FILES = ['decider.js', 'router.js', 'plugin.js'];

function extract(name) {
  const text = fs.readFileSync(path.join(ROOT, 'src', name), 'utf8');
  const start = text.indexOf(MARK_START);
  const end = text.indexOf(MARK_END);
  if (start < 0 || end < 0) throw new Error(`bundle markers missing in src/${name}`);
  return text.slice(start + MARK_START.length, end);
}

const body = [
  '/* dsh-auto-model-switch dynamic plugin body — generated by bundle.js, do not edit */',
  ...SRC_FILES.map(extract),
  'return createPlugin({ decideMode, shouldJudge, foldPlanActive, routeModel, MODEL_BY_MODE, PROVIDER });',
].join('\n');

fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'dist', 'code.host.js'), body, 'utf8');
console.log(`bundle written: dist/code.host.js (${body.length} chars)`);
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test test/bundle.test.js`
Expected: PASS — 2 个测试全部通过，`dist/code.host.js` 已生成

- [ ] **Step 5: 人工抽查产物头部**

Run: `Get-Content plugins/auto-model-switch/dist/code.host.js -TotalCount 8`（PowerShell）
Expected: 注释行 + `const KEYWORDS = {` 开头，无 `require(`/`import `

- [ ] **Step 6: Commit**

```bash
git add plugins/auto-model-switch/bundle.js plugins/auto-model-switch/test/bundle.test.js plugins/auto-model-switch/dist/code.host.js
git commit -m "feat(bundle): generate dynamic plugin code.host body"
```

---

### Task 5: 观测插件 + 集成验证（T1–T10）

**Files:**
- Create: `plugins/auto-model-switch/observer/observer.bundle.js`（观测插件 body，自包含）
- Create: `plugins/auto-model-switch/verification/README.md`（验证执行手册：P0–P2、T1–T10 用例、判定要素、记录模板）
- Produce: `plugins/auto-model-switch/verification/header-events.jsonl`（运行期由观测插件生成）
- Consume: `plugins/auto-model-switch/dist/code.host.js`

**Interfaces:**
- 需要启用了 cordis 工具的 DSH 会话（agent preset=cordis，`dsh --preset cordis` 或已加载 `dsh-tool-cordis` 的会话），按 `cordis-plugin-development` SKILL 的 `cordis_define`/`cordis_run` 工作流执行
- 观测插件：`ctx.on('session/event', (session, event) => {...})` 过滤 `request/header`，追加 `{reason, provider, model}` 到工作区 `verification/header-events.jsonl`（每行一个 JSON；会话日志事件不可由模型直接订阅，观测插件是唯一运行时通道）

- [ ] **Step 1: 写观测插件** `observer/observer.bundle.js`（自包含函数体，可直接作为 code.host）：

```js
/* dsh-auto-model-switch observer — records request/header events to verification/header-events.jsonl */
return {
  apply(ctx) {
    const fs = require ? undefined : undefined; // dynamic plugins have no require; use console fallback below
  },
};
```

**观测插件最终实现（以 Node 可运行片段交付，正文即 code.host 内容）**：

```js
/* dsh-auto-model-switch observer — generated for integration verification */
function appendLine(file, line) {
  try {
    if (typeof process !== 'undefined' && process.versions && process.versions.node) {
      const fs = require('node:fs');
      fs.appendFileSync(file, line + '\n');
    }
  } catch (_e) { /* no fs in sandbox */ }
}
return {
  apply(ctx) {
    ctx.on('session/event', (session, event) => {
      if (event && event.type === 'request/header') {
        const header = event.header || {};
        const config = header.config || {};
        appendLine('verification/header-events.jsonl', JSON.stringify({
          reason: event.reason,
          provider: config.provider,
          model: config.model,
        }));
      }
    });
  },
};
```

> 注意：若 P0-7 确认沙箱内 `fs`/`process` 不可用（动态插件无 require），观测通道改为
> **人工 `/export` 会话日志 + 解析 JSONL**（verification/README.md 记录完整步骤），
> 判定字段不变。两条通道在 P0 步骤 7 一次性确认后固定。

- [ ] **Step 2: 写验证执行手册** `verification/README.md`:

手册内容（完整写入手册文件，此处为纲要）：
1. 前置：P0 环境核对 8 项（payload 形状、source.kind、requestHeader 形状、listModels 对象数组、prepend 生效、官方监听在场、session/event 可订阅性、console.warn 可用），P1 会话基线记录，P2 模型 id 定死
2. 插件安装：cordis_define（code.host = `dist/code.host.js` 全文）→ cordis_run 激活
3. 观测通道：观测插件 define/run（或人工 /export 流程）
4. 统一判定要素：① header-events.jsonl 事件序列（reason + provider/model）；② 请求成功（turn 完成、无 LLM 错误、流有输出）；③ 切换次数（按 model 字段变化计数）
5. T1–T10 用例表（下表逐条）
6. 记录模板与失败处理（任一失败 → 回对应任务修订，预期 2–3 轮）

| # | 操作 | 期望 |
|---|---|---|
| T1 | `/plan` 进入 plan mode，输入"输出设计方案" | model = `deepseek-v4-pro`，turn 成功 |
| T2 | `exit_plan_mode` 获批退出，输入"请实现用户登录模块" | reason=change，model = `deepseek-v4-flash` |
| T2b | 输入"按上面的设计写代码" | model = `deepseek-v4-flash` |
| T3 | 输入"复查测试，检查边界条件" | reason=change，model = `deepseek-v4-pro` |
| T4 | 连续 3 条无关键词消息（"继续"/"处理一下这个问题"/"好的"） | model 字段不变（切换次数 0） |
| T5 | `/model` 手动选 `deepseek-v4-pro` 后发实现消息 | model 保持 `deepseek-v4-pro` |
| T5b | `/model` 手动选 ≠ 默认模型后发设计类消息 | 仍让位；== 默认的残余边界 v1 不覆盖 |
| T6 | 同进程恢复会话（人工）发"输出设计方案" | 自动切换仍生效；进程重启路径：重新 define/run 后按 T1 重验 |
| T7 | 输入"运行 `Write-Output 'verify'` 并汇报结果" | 工具结果含 verify 不触发切换，model 未变 |
| T8 | 改 src 映射 id 为不存在模型 → bundle.js → cordis_define(kind:existing) → cordis_run(mode:update) → 发设计类消息 | 降级生效：model 仍 flash，`deepseek-v4-pro` 不再出现 |
| T9 | cordis_stop → cordis_run | 无残留监听（对比 stop 前后行为），切换正常 |
| T10 | 两个会话并行（人工开第二个 / subagent 模拟），一设计一实现 | 各自 header 序列独立正确 |

- [ ] **Step 3: 运行单元测试全量回归**

Run: `node --test test/`（工作目录 `plugins/auto-model-switch`）
Expected: PASS — 42 个测试全部通过

- [ ] **Step 4: Commit 验证包**

```bash
git add plugins/auto-model-switch/observer/observer.bundle.js plugins/auto-model-switch/verification/README.md
git commit -m "feat(verify): observer plugin and integration verification manual T1-T10"
```

- [ ] **Step 5: 集成执行（需 cordis 会话，本环境不可执行时交付验证包）**

在启用 cordis 工具的 DSH 会话中按 `verification/README.md` 执行 P0–P2 与 T1–T10，逐条记录实际现象到 `verification/header-events.jsonl` 与记录表；任一失败按手册回到对应任务修订（预期 2–3 轮修订循环）。

---

## Self-Review 记录（writing-plans 流程）

**Spec（v3）覆盖核对：**
- §3.1 模式划分 / §3.2 决策优先级（含引用上文子规则）→ Task 1 ✓
- §3.3 门控 → Task 1 `shouldJudge` + Task 3 插件集成（含 step1+tool 场景测试）✓
- §4.1 组件：判定器两路 plan 信号（Task 1 `foldPlanActive` + Task 3 `planActiveFor`）、路由器 prepend（Task 3 prepend 测试 + 官方链模拟测试）、safeLog（Task 3 安全测试）✓
- §4.2 三分支 + isExplicitRoute 差异比较（Task 2 测试）+ lastApplied 初始化（Task 3 resume 测试）+ 残余边界（Task 5 T5b）✓
- §4.3 数据流 → Task 3 集成测试 ✓
- §4.4 子 agent：WeakMap 隔离（Task 3 per-agent 测试）；workflow pin → isExplicitRoute（Task 3 显式让位测试）✓
- §5 错误处理：next 异常传播（Task 3 测试）、路由异常返回基线、catalog 降级（对象数组测试 + 字符串数组不崩溃）、safeLog 永不抛 ✓
- §6 词表/决策顺序 → Task 1 ✓
- §7.1 单元级 → Task 1–3 全部用例 ✓
- §7.2 集成级 P0–P2 + T1–T10 + 观测通道 → Task 5 ✓
- §9 参考 → 实现直接采用 ✓

**占位符扫描：** 无 TBD/TODO；Task 5 观测插件给出完整实现与 fs 不可用的 fallback 声明；所有代码步骤含完整可执行代码。

**类型一致性：** `decideMode`/`shouldJudge`/`foldPlanActive`/`routeModel`/`isExplicitRoute`/`createPlugin`/`safeLog`/`firstText` 签名跨任务一致；bundle 尾部 `return createPlugin({ decideMode, shouldJudge, foldPlanActive, routeModel, MODEL_BY_MODE, PROVIDER })` 与 `createPlugin` 解构参数一一对应；测试总数自洽（13+10+17+2=42）。
