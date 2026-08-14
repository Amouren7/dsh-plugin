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
  const config = { ...rest, provider: PROVIDER, model: MODEL_BY_MODE[mode] ?? MODEL_BY_MODE.implement };
  return { applied: true, config };
}
// === bundle-end ===

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { PROVIDER, MODEL_BY_MODE, isExplicitRoute, routeModel };
}
