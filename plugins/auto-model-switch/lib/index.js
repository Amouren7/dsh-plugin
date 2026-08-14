'use strict';
/**
 * dsh-auto-model-switch — Cordis 插件正式包入口（固化版）
 * 复用 src/ 三模块（decider/router/plugin），组装为 Cordis 插件：
 * 自动按任务类型切换模型（design/review → deepseek-v4-pro，implement → deepseek-v4-flash）。
 */
const { decideMode, shouldJudge, foldPlanActive } = require('../src/decider.js');
const { routeModel, MODEL_BY_MODE, PROVIDER } = require('../src/router.js');
const { createPlugin } = require('../src/plugin.js');

module.exports = {
  name: 'dsh-auto-model-switch',
  apply(ctx, config) {
    const plugin = createPlugin({
      decideMode,
      shouldJudge,
      foldPlanActive,
      routeModel,
      MODEL_BY_MODE,
      PROVIDER,
    });
    return plugin.apply(ctx);
  },
};
