# DSH 自动模型切换插件 — 设计文档

日期：2026-08-14（v3：实现计划评审后结构性修订）
状态：已批准（用户确认按 B 方案执行；评审后确认推荐决策）
目标环境：DSH 0.1.0-rc.6（Cordis 插件架构）

## 修订记录

- v1：初始设计（用户确认 B 方案）
- v2：应用 Software Architect / Codebase Onboarding Engineer / Testing Reality Checker
  三份评审意见：修正模型 id、手动优先三分支、判定门控、错误表按事实改写、
  关键词冲突消解、砍掉 verify 模式、子 agent 策略、路由器展开基线、
  验证方案重写为 T1–T10。
- v4：实现完成并固化安装（2026-08-14）——44/44 单元测试、真实 cordis 会话集成验证通过、已固化至 DSH web profile（cordis.patch.yml + node_modules file: 链接）全局生效、GitHub 仓库 Amouren7/dsh-model-switch；§8 固化为已执行。
- v3：实现计划评审（代码审查员 / 现实核查员 / 架构师第二轮）发现 4 个设计级
  缺陷后结构性修订：路由器 prepend 前置注册（官方监听覆盖问题）、explicitRoute
  差异比较（options 恒填充问题）、安全日志（沙箱 logger 拒绝问题）、plan 信号
  两路获取（isolate 域解析问题）、观测通道、验证用例重写。

## 1. 背景与目标

在 DSH 中实现类似 Claude Code Auto Model Switching 的能力：根据任务类型自动在
DeepSeek 官方双模型之间切换——

- **关键任务**（设计文档、方案评审、最后复查测试等根本性决策）：`deepseek-v4-pro`
- **日常执行**（按设计文档写代码、改代码、跑测试等）：`deepseek-v4-flash`

> 模型 id 使用 DSH 环境模型目录中的真实 id（`dsh-llm-deepseek` 默认目录为
> `deepseek-v4-flash` / `deepseek-v4-pro`，provider `deepseek-official`），
> 不使用 `deepseek-chat`/`deepseek-reasoner`（后者不在目录中，会被 adapter
> 静默透传为未经验证的路由）。

### 非目标（YAGNI）

- 不做 LLM 难度分类器（不做每次请求的模型打分调用）
- 不做多档位模型池（不支持任意 provider/model 组合的 tier 配置）
- 不做 goal 轮次信号（"复查轮"无精确信号，见 §3.2；复查场景由关键词覆盖）
- 不修改 DSH 核心（`dsh-llm`、`dsh-agent-loop`、`dsh-client-ui-model-selection` 均零改动）
- 不做 client 侧 UI 徽标（列为可选后续步骤）

## 2. 已确认的关键决策

| 决策点 | 结论 |
|---|---|
| 判定机制 | 规则引擎（阶段信号驱动），非 LLM 分类器 |
| 模型池 | 仅 DeepSeek 官方双模型：`deepseek-v4-flash`（日常）/ `deepseek-v4-pro`（关键），provider 均为 `deepseek-official` |
| 交付形态 | 先动态插件（会话内 `cordis_define`/`cordis_run`）验证，再固化 |
| 判定架构 | B 方案：任务模式状态机（模式 sticky，模式变才换模型） |
| 注册机制 | 路由器用 **prepend 前置注册**（`ctx.on(name, fn, true)`），对抗官方 `installModelSelection` 的外层覆盖 |
| 手动优先 | 三分支检测；显式路由判据 = `agent.options` 与默认选择**逐字段不同**（入口恒填充默认值，不算显式） |
| 日志通道 | 禁止 `ctx.logger`（沙箱白名单拒绝，访问即抛错）；用安全包装 + `console.warn` |
| verify 模式 | 砍掉（YAGNI；goal 轮次信号语义错位，复查场景由 review 关键词覆盖） |

## 3. 架构：任务模式状态机

插件为每个 agent 维护一个"任务模式"（TaskMode），由阶段信号驱动模式迁移；
模型 = 模式的映射（查表即得）。切换是**阶段化**的：模式不变则不换模型，
避免逐 step 抖动导致 KV cache 反复失效。

### 3.1 任务模式

| 模式 | 语义 | 模型 |
|---|---|---|
| `design` | 设计/规划/写文档 | `deepseek-v4-pro` |
| `review` | 评审/复查/检查/验证 | `deepseek-v4-pro` |
| `implement` | 写代码/改代码/常规执行 | `deepseek-v4-flash` |

`design` / `review` 共享同一模型映射（`deepseek-v4-pro`），分开建模是为了：
① 规则可读；② 未来可扩展不同映射（如 review 用更高档模型）；③ 迁移日志可解释。
模式间迁移可跨任意模式直达（不强制先回落 `implement`），规则 = 决策函数中
优先级最高的命中信号（§3.2）。

### 3.2 判定决策函数（显式优先级，解决关键词冲突）

判定输入：用户消息文本、plan mode 状态。按顺序评估，**先命中的分组胜出**：

| 优先级 | 条件 | 结果模式 | 说明 |
|---|---|---|---|
| 1 | plan mode 激活（`ctx.planMode.get(agent).active === true`） | `design` | 最高优先级，期间一切按设计处理 |
| 2 | 评审关键词命中 | `review` | 复查/审查/检查/验证类 |
| 3 | 实现意图命中 | `implement` | 实现动词或"引用上文设计"模式 |
| 4 | 设计意图词命中 | `design` | 设计/方案/规划/文档撰写类 |
| 5 | 其余一切 | `implement` | 默认兜底 |

**关键词冲突消解**（解决"按上面的设计写代码"被误判为 design 的语义陷阱）：

- 实现组优先级高于设计组（决策函数第 3 步先于第 4 步）：含实现动词
  （写代码/实现/开发/修改/修复/重构/调试/运行/执行/编译/构建/部署/写测试）的
  消息判 `implement`，即使同时含设计名词；
- "引用上文设计"模式（含"上面的/以上的/按/根据/照着" + 设计类词）→ `implement`
  （意图是实现引用对象，不是设计）；
- 裸"写"不单独构成实现动词（避免"写设计文档"误判）；"写文档/编写文档/输出方案/
  起草设计"为文档产物组合 → `design`（第 4 步设计组）；
- 裸"测试"归实现组（"写测试"是实现），评审意图靠"复查/检查/验证/审查"等词表达；
- 关键词匹配为子串匹配、大小写不敏感，作用于用户消息首条文本。

退出规则（随决策函数自然回落）：plan 停用 → 信号 1 消失；消息不含评审/实现/
设计信号 → 默认 `implement`。

> 这是 v1 可配置启发式；已知局限（如"测试"归属）固化阶段可调词表，
> v2 可考虑 LLM 分类器兜底（见 §8）。

### 3.3 判定门控（关键：只在用户消息边界判定）

**判定只在"本 turn 的 step === 1 且 messages 首条为真实用户消息"时执行。**

原因（源码事实）：`agent/pre-step` 每个 step 都触发（`dsh-agent-loop/lib/index.js:531-537`），
step ≥ 2 时 messages 是工具结果/next-step 上下文（`inbox.claim` 语义），
而非用户消息。若不加门控，工具输出中的"检查/verify"等词会在实现任务中途
误切到 `review`。

门控规则：

- `step !== 1` 或 `messages` 为空 → 直接 `next()` 透传，不判定；
- step 1 且首条消息为工具结果注入（非用户来源）→ 透传；
- 子 agent（subagent/workflow/ralph）首个 step 的任务提示视为其"用户消息"，
  参与判定（见 §4.4 子 agent 策略）。

### 3.4 模式 sticky 语义

模式一旦进入，保持到下一个用户消息边界重新判定为止；同一 turn 内
（含工具循环的多个 step）不重新判定。`implement` 是兜底初始模式。

## 4. 组件与数据流

### 4.1 组件

插件本体为一个 Host 侧 Cordis 插件（纯 JS `{ apply(ctx) }`），注册两个 waterfall 监听：

1. **`agent/pre-step` 监听**（判定器）
   - payload：`{ agent, messages, turn, step, signal }`（`agent` 由 dispatch 层注入）
   - 职责：按 §3.3 门控；通过时读取用户消息文本 + plan 信号 → 按 §3.2 决策函数迁移任务模式 → 记录模式变更（内存 + 日志）
   - **plan 信号两路获取**（Web 下 planMode 服务位于 agent preset 的 isolate 隔离域，
     host 层 `ctx.get('planMode')` 解析不到）：
     1. 优先 `agent.ctx.get('planMode')`（agent 作用域 ctx 可解析 isolate 域服务）→
        有效状态 = `pending ?? active`（`dsh-plan-mode/lib/index.js:315-322`）；
     2. 不可用时 fold `agent.session.events` 中最后一条 `plan/mode` 事件
        （`event.type === 'plan/mode'` → `event.data.active`，与官方
        `foldPlanMode` 同语义，`dsh-plan-mode/lib/index.js:73-82`）；
     3. 两者皆不可用 → inactive。
   - **必须调用 `next()` 并返回其结果**（waterfall 协作），判定是纯副作用
   - **try/catch 包住全部判定逻辑**：waterfall 异常不隔离（源码事实：
     `cordis/lib/index.js:317-325` 无捕获，异常直接传播到 turn 导致报错），
     判定失败时保持上一模式并记日志，不得让异常泄漏

2. **`agent/request` 监听**（路由器，**prepend 前置注册**）
   - payload：`{ turn, step, signal }`（`agent` 由 dispatch 层注入）
   - 注册方式：`ctx.on('agent/request', listener, true)`（Cordis `on` 的布尔参数
     即 prepend 简写，`cordis/lib/index.js:335-345,368`，unshift 到监听数组头部）
   - **为什么必须 prepend**：官方 `installModelSelection` 在 agent 创建时注册
     （`dsh-host-apiproxy/lib/index.js:1770`），早于动态插件激活（cordis_run 在
     会话中途）；waterfall 执行序 = 注册顺序，先注册者在最外层、其返回值即最终
     配置。官方 request 监听无条件用会话 selection 覆盖 provider/model
     （`dsh-agent/lib/index.js:287-298`，`selection.assembled` 在首次
     `system-prompt/assemble` 后恒有值，`dsh-host-apiproxy/lib/index.js:1755-1763`
     回落链保证）。不 prepend 则插件内层修改被官方覆盖丢弃。
   - prepend 后：插件为最外层，其返回值即最终配置；`await next()` 得到的基线
     **已包含官方监听覆盖**（= 会话 selection，含 UI picked）→ §4.2 三分支判据
     依然成立，手动优先保留。
   - 职责：`await next()` 取得基线配置 → 按 §4.2 三分支判定 → 命中自动路由时
     **展开基线**再覆盖 `provider`/`model`，模型发生切换时**剥离继承的
     `reasoningEffort`**（与官方 `installModelSelection()` 同款姿势，
     `dsh-agent/lib/types/model-selection.js:38-46`）
   - **try/catch**：`await next()` 放在 try **之外**（next 异常按 cordis 语义
     自然传播，与其他插件一致，插件不重试）；try 只包裹三分支路由逻辑，catch
     返回已取得的基线，不抛错、不返回部分配置
   - 保证：任何路径返回的配置都包含完整 `{ provider, model }`
     （loop 对缺失直接 throw，`dsh-agent-loop/lib/index.js:691`）

3. **日志通道（安全包装）**：动态插件沙箱 ctx 是白名单 Proxy
   （`dsh-cordis-host-runner/lib/index.js:629-661`），`ctx.logger` 不在白名单，
   访问即 `rejectGuard` 抛错——错误隔离会被自己的日志代码击穿。所有日志经
   `safeLog` 安全包装：内部 try/catch + `console.warn`（沙箱白名单内置），
   **永不抛异常**。

### 4.2 手动优先（三分支检测）

判定输入：`agent.options` 初始路由、`next()` 返回的基线 `(provider, model)`、
`ctx.agentDefaultModel.currentSelection()`、插件 `lastApplied`。

| 分支 | 条件 | 行为 |
|---|---|---|
| 1 外部显式指定 | `agent.options` 有声明且与 `currentSelection()` **逐字段不同**（workflow pin 模型、入口 `--model` 覆盖默认值） | **永久让位**（该 agent 全程不接管） |
| 2 默认或自写基线 | 基线 == `currentSelection()` 的 `(provider, model)`，或基线 == 插件 `lastApplied`（上次实际返回的 `(provider, model)`） | 应用本插件映射（切到新目标或保持不变） |
| 3 其余（UI picked 的选择） | 基线既非默认也非自写（用户经 `/model` 选了 ≠ 默认的模型） | 让位，原样返回基线 |

**显式路由判据（差异比较，非空判断）**：Web/headless 入口创建 agent 时
`agent.options` **恒被填充默认选择**（`dsh-host-apiproxy/lib/index.js:1708-1714`、
`dsh-headless/lib/index.js:70-76`），"非空"判据会恒 true 导致永久让位。
正确判据：`agent.options` 中声明的字段与默认选择逐字段比较，任一不同才算显式
指定（`isExplicitRoute(agentOptions, defaultSelection)` 纯函数，实现见计划 Task 2）。
`defaultSelection` 不可用时保守让位（options 有声明即算显式）。

**`lastApplied` 初始化**：插件首次对某 agent 判定时，从
`agent.session.requestHeader()` 读取最后一条已记录配置作为 `lastApplied` 初始值。
这样恢复会话（resume）场景下，官方 selection 回落到最后用过的模型时
（`dsh-host-apiproxy/lib/index.js:1757`），基线 == `lastApplied` → 分支 2 命中 →
自动切换在恢复后仍生效。

**已知残余边界（文档化，v2 可选解决）**：① 用户手动选的模型恰好等于
`currentSelection()` 默认值时，基线 == 默认 → 分支 2 → 插件接管；② 入口显式
`--model` 指定的模型恰好等于默认值时同样无法识别。两边界下用户意图与默认值
相同，插件行为可感知的差异仅在于：用户选了 `deepseek-v4-flash`（默认）后发
设计类消息，插件会切到 `deepseek-v4-pro`。彻底区分需读取 host-apiproxy 的
picked 状态（`dsh-host-apiproxy/lib/index.js:1750-1772`），列为 v2 选项；
v1 验收不覆盖该场景。

**注册顺序是依赖而非假设**：waterfall 执行序 = 注册顺序
（`cordis/lib/index.js:258-263`）。动态插件激活晚于 agent 创建，官方监听必然
先注册；本插件用 prepend（§4.1）确保自己是最外层，**不依赖"官方先执行"的
巧合**。UI 手动选择的让位路径：用户 picked → 官方 selection → 官方监听写入
基线 → 插件 `next()` 读到的基线含该选择 → 分支 3 让位 → 原样返回（含官方值）。

### 4.3 数据流

```
用户消息 → agent/pre-step（门控：step===1 且用户消息？→ 判定器：读消息+plan → 迁移模式）
        → agent/request（路由器：三分支 → 展开基线覆盖 provider/model → 返回）
        → dsh-agent-loop buildRequest → prepareCall → llm.stream
        → request/header 事件（reason: initial/resume/change，模型变更落会话日志）
```

### 4.4 子 agent 策略（subagent / workflow / ralph）

- 全局 ctx 监听会收到所有 agent（主 agent、subagent、workflow、ralph）的事件；
- **不继承父 agent 模式**：每个 agent 独立从 `implement` 起步，按其自身首个
  step 的任务提示独立判定（提示文本参与关键词判定）；
- 状态（模式 + lastApplied）用 `WeakMap<agent, { mode, lastApplied }>` 键控，
  随 agent 对象 GC 自动清理，无泄漏；
- workflow 子 agent 若 pin 了模型（`agentOptions.provider/model`），基线 ≠ 默认
  ≠ 插件自写 → 分支 3 让位，插件不干预（与入口 options 同语义）。

## 5. 错误处理（按源码事实改写）

| 情形 | 实际行为 |
|---|---|
| plan 信号获取失败（`agent.ctx.get('planMode')` 不可用） | 降级 fold 会话 `plan/mode` 事件；两者皆不可用 → inactive（§4.1 两路获取） |
| 判定器抛异常 | **waterfall 不隔离**（异常会传播打爆 turn）→ 判定逻辑必须 try/catch，失败保持上一模式并记日志 |
| 路由器抛异常 | `await next()` 在 try 外（next 异常自然传播）；try 只包路由逻辑，catch 返回已取得的基线 |
| 日志通道 | 沙箱 `ctx.logger` 访问即抛 guard 错 → 全部日志经 `safeLog` 安全包装（try/catch + `console.warn`），永不抛 |
| 基线缺 provider/model | **loop 直接 throw**（`index.js:691`）→ 路由器保证永远返回完整 `{ provider, model }` 或原样基线 |
| 映射模型在目录中不可用 | **加载期校验**：插件激活时经 `ctx.get('llm').listModels('deepseek-official')` 校验映射目标 id（返回形状为 `{id,...}` 对象数组），缺失则显式降级为 `implement` 映射并记日志（不做静默透传）；校验为异步 fire-and-forget，降级在首个请求前完成的时序不保证（T8 以行为证据验证） |
| `prepareCall` 失败 | 仅 `NO_ADAPTER` 时 loop 透传，其余错误直接抛出（`index.js:697-700`）——插件不干预，按 loop 行为（**不在本插件验证范围**，loop 职责） |
| 插件 stop/update | 监听随插件 fiber dispose（Cordis `on()` 注册到 fiber effect），无残留 |
| 模式状态 | 随 agent 的 WeakMap 条目 GC；插件重启后重新初始化（含 lastApplied 从会话 header 恢复） |

## 6. 配置（默认值，插件内常量）

- provider: `deepseek-official`
- 模型映射：`design|review → deepseek-v4-pro`，`implement → deepseek-v4-flash`
- 评审关键词表：`复查, 审查, 检查, 审阅, 评审, 审核, 验证, review, audit, verify, inspect`
- 实现关键词表（动词）：`写代码, 实现, 开发, 修改, 修复, 重构, 调试, 运行, 执行, 编译, 构建, 部署, 写测试, 测试, implement, code, fix, refactor, debug, run, build, test`
- 设计意图词表：`设计, 方案, 规划, 架构, 文档, 起草, 设计文档, design, plan, spec, architecture`
- 文档产物组合（设计组内）：`写文档, 编写文档, 输出方案, 编写方案, 起草设计`
- 引用上文模式（实现组内）：`上面的, 以上的, 按, 根据, 照着` + 设计类词
- 判定仅在 §3.3 门控通过后，对用户消息首条文本做子串匹配（大小写不敏感）
- 决策顺序固定为 §3.2 优先级表

> 动态插件阶段配置为插件内常量；固化阶段再迁移为可配置 schema
> （字段：provider、per-mode model、三组关键词表、决策顺序）。

## 7. 验证方案（v2 重写，可验收）

### 7.1 单元级（代码审查时）

- 判定器纯函数：给定 (消息, planMode, step, 消息来源) → 期望模式，覆盖：
  §3.2 全部优先级分支、§3.3 门控分支（step≥2 透传、工具结果透传）、
  关键词冲突用例（"按上面的设计写代码" → implement、"写设计文档" → design、
  "复查测试，检查边界条件" → review）
- 路由器纯函数：给定 (基线, 模式, lastApplied, 默认选择) → 期望返回值，
  覆盖三分支全部路径 + 剥离 reasoningEffort + 切换/不切换两种场景

### 7.2 集成级（动态插件实测，核心验收）

**前置（每轮验收第一步执行并记录）**：

- P0 环境核对（mock 与真实环境的形状对齐，逐项确认并记录）：
  1. `agent/pre-step` payload 形状 `{messages, turn, step, signal}` + `agent` 注入；
  2. 消息 `source.kind` 取值（user/tool/plugin/model）；
  3. `session.requestHeader()` 返回形状（`{config:{provider,model},...}`）；
  4. `ctx.get('llm').listModels('deepseek-official')` 返回**对象数组**
     `[{id,name,...}]`（非字符串数组）；
  5. `ctx.on(name, fn, true)` prepend 生效（`cordis_inspect_list` 或行为验证）；
  6. 官方 `installModelSelection` 监听在场（行为验证：无插件时 /model 切换生效）；
  7. `session/event` 可订阅性（观测插件能否收到 `request/header`）；
  8. 动态插件沙箱中 `console.warn` 可用。
- P1 记录会话基线：观测文件首条 `request/header`（reason=initial）的
  `provider`/`model`；确认 deepseek-official 路由已注册、目录内容
  （`ctx.get('llm').listModels('deepseek-official')` 或 /model UI）。
- P2 定死测试用模型 id：`deepseek-v4-flash` / `deepseek-v4-pro`
  （与 §6 映射一致）。

**观测通道（必备，先于任何用例）**：`request/header` 是会话日志事件
（`session.append`），**不是 dispatch 事件，模型无法直接订阅**
（`dsh-agent-loop/lib/index.js:709-718`）。验证用观测插件：

- 另建一个动态插件（观测器），`ctx.on('session/event', (session, event) => {...})`
  过滤 `event.type === 'request/header'`，把 `{ reason, provider, model }`
  追加写入工作区 `verification/header-events.jsonl`；
- 观测器不可用时（P0-7 失败），fallback 人工 `/export` 会话日志 + 解析 JSONL，
  判定人按同一字段核对。

**统一判定要素**（每条用例都要核对）：

1. `verification/header-events.jsonl` 中 `request/header` 事件序列：
   reason（initial/resume/change）+ `provider`/`model`；
2. 请求成功：turn 完成、无 LLM 错误块、流有输出（**不能只看模型字段**）；
3. 切换次数精确计数（**不能数事件条数**：tools 变化也会产生 change 事件，
   看 model 字段是否实际变化）。

**用例表**（任一失败即整轮验收失败，逐条记录实际现象作为修订输入）：

| # | 操作 | 期望 |
|---|---|---|
| T1 | `/plan` 进入 plan mode，输入"输出设计方案" | 观测到 model = `deepseek-v4-pro`，turn 成功 |
| T2 | `exit_plan_mode` 获批退出（pending 语义：下一 pre-step 生效），输入"请实现用户登录模块" | reason=change，model = `deepseek-v4-flash` |
| T2b | 输入"按上面的设计写代码"（含设计词引用的实现意图） | model = `deepseek-v4-flash`（实现组优先于设计组） |
| T3 | 输入"复查测试，检查边界条件" | reason=change，model = `deepseek-v4-pro` |
| T4 | 连续 3 条无关键词消息（如"继续"、"处理一下这个问题"、"好的"） | 全程 model 字段不变（切换次数 0） |
| T5 | `/model` 手动选择 `deepseek-v4-pro` 后发实现消息 | model 保持 `deepseek-v4-pro`（UI picked ≠ 默认 → 分支 3 让位） |
| T5b | `/model` 手动选择 ≠ 默认的模型后发设计类消息 | 仍让位；手动选 == 默认的残余边界见 §4.2，v1 不覆盖 |
| T6 | 同进程恢复会话（人工操作：结束会话 → 恢复），发"输出设计方案" | 自动切换仍生效（lastApplied 从会话 header 恢复）；**进程重启路径**：动态插件丢失（SKILL 声明），需重新 define/run 后按 T1 重验 |
| T7 | 单条消息内制造工具结果含判定词：提示词"运行 `Write-Output 'verify'` 并汇报结果"（用户文本不含判定词） | 工具结果含 verify 不触发切换，model 字段未变化（门控生效） |
| T8 | 错误路径：改 src 映射 id 为不存在的模型 → 跑 bundle.js → `cordis_define`（kind:existing 追加新 package）→ `cordis_run`（mode:update）；再发设计类消息 | 行为证据：降级后设计类请求 model 仍为 flash，`deepseek-v4-pro` 不再出现（不依赖日志）；判定器抛异常注入后 turn 正常完成且 model 未变 |
| T9 | `cordis_stop` 停用 → 重新 `cordis_run` 启用 | 无残留监听（对比 stop 前后观测文件行为），模式状态重置/恢复，切换正常 |
| T10 | 两个会话并行（人工开第二个会话，或 subagent 模拟第二个 agent），一个跑设计任务一个跑实现任务 | 互不串扰（两个会话各自的 header 事件序列独立正确） |

**观测手段**：观测插件写 `verification/header-events.jsonl`（每行
`{"reason":"initial|resume|change","provider":"...","model":"..."}`）；
fallback：人工 `/export` 会话日志 → 解包 → 解析 JSONL 中 `request/header` 事件。

## 8. 后续步骤（固化阶段，另行规划）

- 打包为正式插件（npm 包 + 插件清单安装），配置 schema 化
  （provider、per-mode model、三组关键词表、决策顺序）
- 可选 client UI：会话中显示当前任务模式徽标
- 可选：模式迁移历史可视化
- 可选 v2：LLM 分类器兜底（规则无法判定的消息走 flash 打分）；最小切换间隔
  （若实测切换仍频繁）

## 9. 参考（DSH 0.1.0-rc.6 源码事实，经事实核查员逐条核实 + 评审复核）

- `dsh-agent-loop/lib/index.js:685-689` — `agent/request` waterfall：payload
  `{ turn, step, signal }`，`next()` 后返回配置即可替换请求模型
- `dsh-agent-loop/lib/index.js:672-684` — 请求种子：第二次起取自持久化
  `request/header`（上次实际使用的模型），非每次从默认值出发
- `dsh-agent-loop/lib/index.js:501-508` — `agent/pre-step` waterfall：payload
  `{ messages, turn, step, signal }`；每个 step 都触发
- `dsh-agent-loop/lib/index.js:709-718` — `request/header` 会话日志事件
  （reason: initial/resume/change，`header.config` 含 provider/model；**非
  dispatch 事件，不可直接订阅**）
- `dsh-agent-loop/lib/index.js:691` — 最终配置缺 provider/model 直接 throw
- `dsh-agent-loop/lib/index.js:697-700` — `prepareCall` 仅 `NO_ADAPTER` 放行
- `dsh-agent/lib/index.js:272-303` — 官方 `installModelSelection`：`agent/request`
  监听**无条件**用 `selection.assembled` 覆盖 provider/model（:287-298）
- `dsh-agent/lib/types/model-selection.js:17-52` — 同款双 waterfall 姿势（剥离
  继承 reasoningEffort，:38）
- `cordis/lib/index.js:258-263, 317-325` — waterfall 执行序 = 注册顺序；
  异常不隔离
- `cordis/lib/index.js:335-345, 368` — `register` 支持 `options.prepend`
  （unshift）；`ctx.on(name, listener, true)` 布尔简写
- `dsh-agent/lib/types/dispatch.js:37-42` — payload 注入 `agent`；emit 模式隔离
- `dsh-plan-mode/lib/index.js:73-82` — `foldPlanMode`：`plan/mode` 事件
  `{ type, data: { active } }`，最后一个 wins
- `dsh-plan-mode/lib/index.js:125-140` — 官方 pre-step 监听先 `await next()`
  再冲刷 pending（插件读到的是未冲刷状态，须用 `pending ?? active`）
- `dsh-plan-mode/lib/index.js:315-322` — `planMode.get(agent)` →
  `{ active, pending? }`（pending 可选）
- `dsh-agent-default-model/lib/index.js:56-58` — `currentSelection()` →
  `{ provider, model, reasoningEffort? }`
- `dsh-host-apiproxy/lib/index.js:1708-1714` — Web 创建 agent 时 `agentOptions()`
  **恒填充默认选择**（`defaults.defaultModelSelection()`）
- `dsh-host-apiproxy/lib/index.js:1750-1772` — 会话级 selection：
  picked → 回落 request/header 最后配置 → 默认选择（回落链恒有值）
- `dsh-host-apiproxy/lib/index.js:1770` — `installModelSelection(agent.ctx,
  selection)` 在 agent 创建 setup 时注册（早于动态插件激活）
- `dsh-headless/lib/index.js:70-76` — headless 创建 agent 同样恒填充
  `agentOptions` 默认值
- `dsh-cordis-host-runner/lib/index.js:629-661` — 动态插件沙箱 ctx 白名单
  Proxy：`ctx.logger` 等未声明属性访问即 `rejectGuard` 抛错；
  `ctx.get`/`ctx.on`（含 prepend）可用
- `dsh-llm-deepseek/lib/index.js:633-641` — 默认目录 id：
  `deepseek-v4-flash` / `deepseek-v4-pro`（provider `deepseek-official`）
- `dsh-llm-deepseek/lib/index.js:505-526` — `resolveModel` 对未收录 id 透传
- `dsh-session/lib/index.js:1467-1472` — `session/event` firehose：监听签名
  `(session, event)`，可订阅会话日志事件（观测通道）
- `dsh-subagent-in-process-driver/lib/index.js:179`、`dsh-workflow-worker-thread/lib/index.js:482-492`
  — subagent/workflow 走同一 agent loop；workflow 子 agent 可 pin 模型
- `dsh-llm/README.zh.md:90-92` — KV cache：DSH 侧透传，缓存复用与路由边界
  属于所选适配器和提供方；切换模型的缓存影响由提供方决定（DeepSeek 官方 API
  按 (model, prefix) 计缓存，切换即前缀缓存冷启动）
- `dsh/config/agent-presets/cordis/skills/cordis-plugin-development/SKILL.md`
  — 动态插件开发规范（cordis_define/cordis_run 工作流；版本语义：
  package 不可变，更新须 kind:existing 追加 + mode:update）
- `dsh-tool-cordis/lib/index.js` — cordis_inspect_list/query/self/define/run/
  stop/undefine 工具注册
