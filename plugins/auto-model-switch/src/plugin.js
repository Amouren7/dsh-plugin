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
// firstText 为模块级导出（spec 接口契约），供插件内部与外部复用。
function firstText(message) {
  const blocks = message && message.content;
  if (!Array.isArray(blocks)) return '';
  const block = blocks.find((b) => b.type === 'text');
  return block && typeof block.text === 'string' ? block.text : '';
}

function createPlugin({ decideMode, shouldJudge, foldPlanActive, routeModel, MODEL_BY_MODE, PROVIDER, safeLog: log = safeLog }) {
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
            log(`model ${model} for mode ${mode} missing in catalog; downgrading to ${MODEL_BY_MODE.implement}`);
            MODEL_BY_MODE[mode] = MODEL_BY_MODE.implement;
          }
        }
      })
      .catch((error) => log(`catalog check failed: ${String(error && error.message || error)}`));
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
          log(`decider failed; keeping mode: ${String(error && error.message || error)}`);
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
          log(`router failed; passing baseline: ${String(error && error.message || error)}`);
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
