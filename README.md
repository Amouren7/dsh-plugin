# DSH 自动模型切换插件（auto-model-switch）

在 DSH（DeepSeek Harness，Cordis 插件架构）中实现 **Claude Code 式模型自动切换**：
根据任务类型自动在 DeepSeek 官方双模型间路由——

- **关键任务**（设计/方案/评审/复查/检查/验证）→ `deepseek-v4-pro`
- **日常执行**（写代码/改代码/实现/跑测试）→ `deepseek-v4-flash`

> 状态：**核心机制真实环境验证通过**（42/42 单元测试 + cordis 会话集成验证）。
> 当前为动态插件形态；固化安装见文末。

## 项目结构

```
D:\Deepseek Project\auto-model-switch\
├── AGENTS.md                        # 项目规则（工作流约定：文档评审并行 / 执行串行）
├── README.md                        # 本文件
├── docs/
│   └── superpowers/
│       ├── specs/2026-08-14-dsh-auto-model-switch-design.md   # 设计文档（spec v3）
│       └── plans/2026-08-14-dsh-auto-model-switch.md          # 实现计划（v2）
└── plugins/auto-model-switch/       # 插件本体
    ├── package.json                 # node:test 测试入口（npm test = node --test）
    ├── bundle.js                    # 拼装动态插件函数体（→ dist/code.host.js）
    ├── dist/code.host.js            # 动态插件产物（cordis_define 的 code.host 参数）
    ├── src/                         # 源码（三模块，纯 JS 无依赖）
    │   ├── decider.js               # 判定器：5 级优先级决策 + 门控 + plan fold
    │   ├── router.js                # 路由器：三分支手动优先 + 展开基线
    │   └── plugin.js                # Cordis 组装：prepend 路由 + WeakMap 隔离 + 安全日志
    ├── test/                        # 42 个单元测试（node:test）
    ├── observer/observer.bundle.js  # 观测插件（session/event → header 记录）
    └── verification/                # 集成验证包
        ├── README.md                # 验证手册（P0-P2 / T1-T10 / 判定要素）
        ├── EXECUTE.md               # cordis 会话一键执行入口
        ├── verification-record.md   # 验证会话 agent 详细记录
        ├── verification-record-final.md  # 验证最终结论（综合版）
        └── driver/                  # 自主驱动脚本（RPC 驱动 cordis 会话，可复用）
```

## 核心机制（简述）

| 模块 | 职责 |
|---|---|
| 判定器 `decideMode` | 优先级：plan 激活 > 评审词 > 实现词/引用上文 > 文档产物/设计词 > 默认 implement；门控：仅 step===1 且首条 `source.kind==='user'` 时判定 |
| 路由器 `routeModel` | 三分支：显式指定（workflow pin/`--model`）让位；基线==默认或==插件上次写入→接管；其余（UI picked）让位；接管时展开基线、剥离继承 reasoningEffort |
| 插件 `apply` | `agent/request` **prepend 注册**（对抗官方 `installModelSelection` 外层覆盖）；`agent/pre-step` 判定；WeakMap 按 agent 隔离；`safeLog` 永不抛；加载期目录校验降级 |

设计要点与源码依据：见 `docs/superpowers/specs/...-design.md`（§9 附全部 DSH 源码行号事实）。

## 使用

```bash
cd plugins/auto-model-switch
npm test          # 42 个单元测试
```

**动态插件激活**（备用，会话级，仅调试用）：在 cordis preset 会话中按 `verification/EXECUTE.md` 执行
（read `dist/code.host.js` → `cordis_define(kind:"new")` → `cordis_run`）。

**集成验证**（T1–T10）：按 `verification/README.md`；可复用 `verification/driver/`
RPC 驱动脚本自动化执行（需 DSH web 实例运行）。

## 验证状态

| 项 | 状态 |
|---|---|
| 单元测试 | ✅ 42/42 |
| 真实环境核心机制（T2b/T3/T4/T7/T8） | ✅ PASS（request/header 观测实证） |
| PENDING-HUMAN 用例（T1/T2/T5/T5b/T6/T9/T10） | ⏸ 需 GUI 人工（分支已由单测覆盖） |

## 固化安装（下一步，未执行）

当前为动态插件（会话级，重启失效）。正式使用需固化为 npm 插件包并挂入 DSH profile
配置（`~/.dsh/profiles/web/cordis.patch.yml`），全局生效。固化时直接复用 `src/`
三模块（弃用 bundle），配置 schema 化。见 spec §8。
