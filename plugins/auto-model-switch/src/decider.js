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
  const safeText = typeof text === 'string' ? text : '';
  if (planActive) return 'design';
  if (containsAny(safeText, KEYWORDS.review)) return 'review';
  if (containsAny(safeText, KEYWORDS.implement)) return 'implement';
  if (containsAny(safeText, KEYWORDS.reference) && containsAny(safeText, KEYWORDS.design)) return 'implement';
  if (containsAny(safeText, KEYWORDS.docProduct)) return 'design';
  if (containsAny(safeText, KEYWORDS.design)) return 'design';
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
