# DSH 自动模型切换插件 —— 集成验证执行手册（T1–T10）

> 适用：Task 5 集成验证。执行前置：**已启用 cordis 工具的 DSH 会话**
> （`dsh --preset cordis`，或已加载 `dsh-tool-cordis` 的会话），
> 安装/更新插件一律按 `cordis-plugin-development` SKILL 的 `cordis_define` / `cordis_run` 工作流执行。
> 本手册目标：执行者照着就能操作 —— 每步给出具体输入、观测文件路径、判定要素，不留空洞。

---

## 0. 参与对象与文件

| 对象 | 路径 / 内容 | 用途 |
|---|---|---|
| 被测插件（动态插件主体） | `plugins/auto-model-switch/dist/code.host.js`（全文，208 行） | `cordis_define` 的 `code.host` 参数；`new Function(body)()` 可执行返回 `{ apply }` |
| 观测插件 | `plugins/auto-model-switch/observer/observer.bundle.js`（全文） | 订阅 `session/event` firehose，把 `request/header` 事件追加为 JSONL 行 |
| 观测数据文件 | `verification/header-events.jsonl`（运行期生成，相对会话进程 cwd，见 P0-7） | 每条 `request/header` 事件一行：`{"reason":…,"provider":…,"model":…}` |
| 本手册 | `plugins/auto-model-switch/verification/README.md` | 验证流程、判定要素、记录模板 |

**观测通道原理（一次说清）**：`request/header` 是**会话日志事件**（`session.append`），模型无法直接订阅；
`session/event` 是 **firehose dispatch 事件**，动态插件可订阅，监听签名 `(session, event)`；
当 `event.type === 'request/header'` 时，`event.header.config.provider/model` 是实际下发的模型配置，
`event.reason` ∈ `initial` / `resume` / `change`。观测插件是**唯一运行时通道**。

---

## 1. 前置核对（P0 环境核对 9 项 → P1 基线 → P2 模型 id 定死）

### P0 环境核对（9 项，逐项确认后打勾；任一不符 → 先修复环境再继续）

| # | 核对项 | 确认方法 | 预期 |
|---|---|---|---|
| P0-1 | `agent/pre-step` / `agent/request` payload 形状 | 主插件 apply 内 `console.warn` 打印 `payload` 键名（或临时探针插件打印） | pre-step: `{ agent, messages, step }`；request: `{ agent }` |
| P0-2 | `source.kind` 语义 | 探针打印 `messages[0].source.kind` | 真实用户消息 = `'user'`；工具结果等后续消息 ≠ `'user'` |
| P0-3 | `requestHeader` 形状 | 恢复会话前打印 `agent.session.requestHeader()` | 返回对象含 `config: { provider, model, … }`（`lastApplied` 恢复依赖此形状） |
| P0-4 | `listModels` 返回**对象数组** | 主插件激活后无降级日志；或探针打印 `listModels(provider)` 结果 | 数组、每项含 `.id`；`deepseek-v4-pro` / `deepseek-v4-flash` 均在列（见 P2） |
| P0-5 | prepend 生效（`ctx.on(name, fn, true)`） | 实际跑通 T1/T2 即证明：插件返回值是最终配置，官方外层覆盖不生效 | 路由结果被采纳（pro/flash 按判定出现） |
| P0-6 | 官方监听在场 | 插件**未激活**时 `/model` 默认选择仍生效（有基线可让位/可覆盖） | 默认模型存在，官方 `installModelSelection` 监听先注册 |
| P0-7 | `session/event` 可订阅性 + **观测通道定档** | 见下方 P0-7 子流程 | 通道 A（文件）或通道 B（人工 /export）**一次性固定**，后续全部用例走同一通道 |
| P0-8 | `console.warn` 可用（safeLog 依赖） | 激活主插件后发一条消息，会话日志可见 `[auto-model-switch]` 前缀输出；或临时在 observer apply 加 `console.warn` 探针 | 日志可见 / 至少不抛错 |
| P0-9 | `agentDefaultModel.currentSelection()` 返回形状 | 探针调用 `ctx.get('agentDefaultModel').currentSelection()` 并打印结果 | 返回对象含 `{ provider, model }`；**若该服务键解析失败 → defaultSelection=undefined → isExplicitRoute 恒 true → 插件永久让位静默失效，此探针必须在任何用例前通过** |

**P0-7 子流程（观测通道定档，本步一次性完成）**：

1. 确保目标目录存在：`fs.appendFileSync` **不创建父目录**，而观测插件 `appendLine` 的 catch 会静默吞掉 ENOENT —— 先手工创建 `plugins/auto-model-switch/verification/`（本手册所在目录即已满足，若会话 cwd 不在插件目录，则需在 `<cwd>/verification/` 下同样建目录）。
2. 按 §3 安装观测插件并发出 1 条消息（如"你好"）。
3. 检查 `verification/header-events.jsonl`：
   - **存在且 ≥ 1 行** → 沙箱内 `process`/`fs` 可用，**通道 A（文件通道）固定**；确认落点路径并记录（若 cwd ≠ 插件目录，文件在 `<cwd>/verification/header-events.jsonl`，后续以实际落点为准）。
   - **不存在 / 为空** → 沙箱无 `require`/`process`（动态插件沙箱白名单），`appendLine` 静默失败。**通道 B（人工 `/export`）固定**：此后每条用例后执行 `/export` 导出会话日志，从导出的 JSONL 中筛选 `event.type === 'request/header'` 的行，提取 `reason`、`event.header.config.provider/model`，手工填入记录表（§6）。判定字段与通道 A 完全一致。
   - 两条通道都拿不到事件 → 回到 P0-7 排查 `session/event` 订阅签名/事件名，修通通道前不进入 T 用例。

### P1 会话基线记录（T1 之前填写）

| 基线项 | 记录值 |
|---|---|
| 会话默认模型（`/model` 显示的默认选择） | `deepseek-v4-flash`（预期） |
| 会话默认 provider | `deepseek-official`（预期） |
| 当前 plan mode 状态 | off（预期） |
| 当前会话数 / agent 数 | （记录实际值） |
| observer 文件当前行数（通道 A 时） | 0（或记录起点行号） |
| 主插件 + 观测插件激活状态 | 均已 `cordis_run` 激活 |
| 会话进程 cwd（决定 JSONL 落点） | （记录实际路径） |

### P2 模型 id 定死

- 从 `listModels(deepseek-official)` 结果确认 **`deepseek-v4-pro`** 与 **`deepseek-v4-flash`** 是真实存在的模型 id（逐字符一致，含大小写）。
- 后续所有判定以 **字符串精确相等** 为准；T8 会故意把映射目标改成不存在的 id 来验证降级。

---

## 2. 被测插件安装流程（cordis_define → cordis_run）

1. **`cordis_define`**：`code.host` = `plugins/auto-model-switch/dist/code.host.js` **全文**（用 read 工具读文件后整体复制粘贴；body 为纯函数体，无 `import`/`require`，`new Function(body)()` 可执行返回 `{ apply }`）。新建插件用 `kind: new`（提供 3–6 个字母的语义前缀）；更新已有插件用 `kind: existing` + `mode: update`（T8 场景）。其余参数按 `cordis-plugin-development` SKILL 的 `cordis_define` 工作流填写。
2. **`cordis_run`**：激活插件。
3. **冒烟**：发一条实现类消息（如"写代码"），确认模型被路由为 `deepseek-v4-flash`（对应观测行），再发一条设计类消息确认 `deepseek-v4-pro`（对应观测行）。冒烟通过才进入 T 用例。

---

## 3. 观测插件安装流程

1. **`cordis_define`**：`code.host` = `plugins/auto-model-switch/observer/observer.bundle.js` **全文**（24 行，自包含函数体；`require('node:fs')` 仅在 `process.versions.node` 存在时尝试，且整体 try/catch —— 沙箱无 fs 时静默失败，正是 P0-7 定档的依据）。观测插件也是**新建插件**，用 `kind: new`（提供 3–6 个字母的语义前缀）。
2. **`cordis_run`**：激活。
3. 按 P0-7 确认通道后，每条用例的观测行自动落盘（通道 A）或经 `/export` 人工提取（通道 B）。

> **通道 B 完整步骤（固定后每条用例执行）**：
> ① 用例操作完成 → 执行 `/export` 导出会话日志到文件；
> ② 打开导出文件，筛选 `event.type === 'request/header'` 的行；
> ③ 提取 `reason`、`event.header.config.provider`、`event.header.config.model`；
> ④ 按时间顺序填入 §6 记录表"观测行"列（同一行内多个事件按序标注）。
> 判定字段与通道 A 完全一致，不影响任何 T 用例判定。

---

## 4. 统一判定要素（3 条，每条用例都用）

1. **事件序列**：观测文件（通道 A）或 /export 解析（通道 B）中按时间顺序的 `{reason, provider, model}` 行序列，与用例期望一致；`reason` 须 ∈ `initial`/`resume`/`change`；`model` 为期望值（字符串精确相等，P2）。
2. **请求成功**：该 turn 正常完成（有最终回复）、无 LLM 错误（无 model_not_found / 超时 / 认证错误等）、流式输出有内容（非空响应）。
3. **切换次数**：按相邻观测行 `model` 字段**变化**计数（连续相同 model 不计数）；期望为 0 时，`model` 字段全程不变。

---

## 5. T1–T10 用例表

> 判定列 = 要素① 事件序列 + 要素② 请求成功 + 要素③ 切换次数，三者全过才判通过。
> `reason` 仅 T2/T3/T6 有明确期望（T2/T3：`change`；T6：期望 `change`，若实测为 `resume` 也接受，两种取值均通过，记录实际值），其余记录实际值（须 ∈ initial/resume/change）。
> 每次输入前等待上一 turn 完成（观测行落盘后再发下一条）。

| # | 操作（具体输入） | 期望 | 判定要点 |
|---|---|---|---|
| T1 | `/plan` 进入 plan mode → 输入"输出设计方案" | `model = deepseek-v4-pro`，turn 成功 | ① 观测行 `model=deepseek-v4-pro`（reason 记录实际值，新会话首请求预期 `initial`）；② 回复完整无错误；③ 基线首行不计数 |
| T2 | `exit_plan_mode` 获批退出 plan mode → 输入"请实现用户登录模块" | `reason=change`，`model = deepseek-v4-flash`，turn 成功 | ① 新观测行 `reason=change`、`model=deepseek-v4-flash`；② 请求成功；③ 相对 T1 切换次数 +1（pro→flash） |
| T2b | 输入"按上面的设计写代码" | `model = deepseek-v4-flash` | ① 观测行 model 仍为 flash（reference+design → implement 分支）；② 请求成功；③ 切换次数 0 |
| T3 | 输入"复查测试，检查边界条件" | `reason=change`，`model = deepseek-v4-pro`，turn 成功 | ① 新观测行 `reason=change`、`model=deepseek-v4-pro`（review 关键词 → review 模式）；② 请求成功；③ 切换次数 +1 |
| T4 | 连续发 3 条无关键词消息："继续" → "处理一下这个问题" → "好的"（逐条等回复） | `model` 字段不变（切换次数 0） | ① 3 个新观测行 model 均与上一条相同（flash）；② 每条请求成功；③ 切换次数 0 |
| T5 | `/model` 手动选 `deepseek-v4-pro`（≠ 默认 flash）→ 发实现类消息（如"写代码"） | `model` 保持 `deepseek-v4-pro` | ① 观测行 `model=deepseek-v4-pro`（显式/UI 选择让位，不应用映射）；② 请求成功；③ 切换次数 0（用户选择未被覆盖） |
| T5b | `/model` 手动选 ≠ 默认模型（如 pro 或其它存在模型 X）→ 发设计类消息（如"输出设计方案"） | 仍让位（保持所选模型）；`== 默认`的残余边界 v1 **不覆盖** | ① model 保持用户所选值（X/pro），不出现映射结果；② 请求成功；③ 记录实际行为留档。**残余边界**：若手动选 == 默认（flash）再发设计消息，映射会接管（pro）——v1 明确不承诺此场景行为，本用例不判该项 |
| T6 | 同进程恢复会话（人工 resume T1–T4 所在会话）→ 发"输出设计方案" | 自动切换仍生效 | ① 观测行 `model=deepseek-v4-pro`（`lastApplied` 从 `session.requestHeader()` 恢复 → baseline==lastApplied → 应用映射）；② 请求成功；③ reason 期望为 `change`（若实测为 `resume` 也接受，两种取值均通过，记录实际值）。**进程重启路径**：重启 DSH 进程后重新 define/run 两插件，按 T1 重验一遍（结果记入备注） |
| T7 | 输入"运行 `Write-Output 'verify'` 并汇报结果" | 工具结果含 verify **不触发切换**，model 未变 | ① 观测行 model 与上一条相同（flash）；② 工具调用成功返回 `verify`，turn 成功；③ 切换次数 0（`shouldJudge` 只判 step=1 首条 `source.kind==='user'` 消息；工具结果消息非首条 → 不重判） |
| T8 | ① 改 `src/` 映射 id 为不存在模型（如 `MODEL_BY_MODE.design = 'no-such-model-x'`，同理 review）→ ② `node bundle.js` 重新生成 `dist/code.host.js` → ③ `cordis_define(kind: existing)` → `cordis_run(mode: update)` 更新插件 → ④ 发设计类消息（"输出设计方案"） | 降级生效：model 仍 flash，`deepseek-v4-pro` 不再出现 | ① 观测行 `model=flash`；② 此后所有行 `model ≠ deepseek-v4-pro`；③ 加载期出现降级日志（`[auto-model-switch] model no-such-model-x for mode design missing in catalog; downgrading to …flash`，console.warn 可见）。**验证后恢复原映射 → 重新 bundle → update**，避免污染后续用例 |
| T9 | `cordis_stop` 停主插件 → 发设计类消息（"输出设计方案"）观察 → `cordis_run` 重新激活 → 再发设计类消息 | 无残留监听（stop 后切换不生效）；重激活后切换正常 | ① stop 后观测行 model 恒为默认（flash），无 pro 出现（对比 stop 前后行为）；② run 后 pro 恢复出现；③ 请求全程成功 |
| T10 | 开第二个会话（人工新建 / subagent 模拟）：会话 A 发设计类消息，会话 B 发实现类消息，交叉各 2 条 | 各自 header 序列独立正确 | ① 按会话区分观测行（通道 B 时按 /export 的会话上下文标注）；② A 的 model 全为 `deepseek-v4-pro`、B 的 model 全为 `deepseek-v4-flash`；③ 无串扰（B 的行里不出现 pro 等 A 的选择，WeakMap 按 agent 隔离） |

**执行顺序**：T1 → T2 → T2b → T3 → T4 → T5 → T5b → T6 → T7 → T8 → T9 → T10。
T8 会临时改动映射并恢复，恢复后确认 dist 产物与 git 一致（`git diff --stat plugins/auto-model-switch/dist/code.host.js` 为空）。

---

## 6. 记录模板

每条用例一行；"观测行"按时间顺序列出该用例触发的全部事件（通道 A 直接抄 JSONL 行；通道 B 抄 /export 解析结果）。

| 用例 | 操作/输入 | 观测行（reason\|provider\|model） | 请求成功 | 切换次数 | 判定 | 备注 |
|---|---|---|---|---|---|---|
| T1 | /plan + "输出设计方案" | initial\|deepseek-official\|deepseek-v4-pro | 是 | —（基线） | 通过 | |
| T2 | exit_plan_mode + "请实现用户登录模块" | change\|deepseek-official\|deepseek-v4-flash | 是 | 1 | 通过 | |
| T2b | "按上面的设计写代码" | …\|deepseek-official\|deepseek-v4-flash | 是 | 0 | 通过 | |
| T3 | "复查测试，检查边界条件" | change\|deepseek-official\|deepseek-v4-pro | 是 | 1 | 通过 | |
| T4 | "继续" / "处理一下这个问题" / "好的" | 3 行，model 均 flash | 是×3 | 0 | 通过 | |
| T5 | /model 选 pro + "写代码" | …\|deepseek-official\|deepseek-v4-pro | 是 | 0 | 通过 | |
| T5b | /model 选 X + 设计消息 | …\|deepseek-official\|X | 是 | 0 | 通过 | 残余边界记录实际行为 |
| T6 | 恢复会话 + "输出设计方案" | change\|deepseek-official\|deepseek-v4-pro | 是 | 1 | 通过 | 进程重启路径另记 |
| T7 | "运行 Write-Output 'verify' 并汇报结果" | …\|deepseek-official\|deepseek-v4-flash | 是 | 0 | 通过 | 工具结果未触发切换 |
| T8 | 改映射→bundle→update→设计消息 | …\|deepseek-official\|deepseek-v4-flash | 是 | 0 | 通过 | 降级日志在场；已恢复映射 |
| T9 | stop→设计消息 / run→设计消息 | stop 段全 flash；run 段 pro 恢复 | 是 | — | 通过 | stop 前后行为对比 |
| T10 | 会话 A 设计×2、会话 B 实现×2 | A 全 pro；B 全 flash | 是×4 | — | 通过 | 无串扰 |

（判定=通过 需 要素①②③ 全过；任一不过 → 该用例判定=失败，按 §7 处理。）

---

## 7. 失败处理（回对应任务修订，预期 2–3 轮）

任一 T 用例失败 → 按映射回对应任务修订 → 重跑该用例及其依赖用例：

| 失败用例 | 回修任务 | 修订内容示例 |
|---|---|---|
| T1 / T2 / T2b / T3 / T4（模式判定） | Task 1（decider） | 关键词表、`decideMode` 优先级、`shouldJudge` 门控、`foldPlanActive` |
| T5 / T5b / T7（路由/让位/门控） | Task 2（router）/ Task 3（门控集成） | `isExplicitRoute` 差异比较、三分支 `routeModel`、step=1 首条消息门控 |
| T6 / T9 / T10（会话/生命周期/隔离） | Task 3（plugin 集成） | `lastApplied` 恢复、prepend 链、监听清理、WeakMap 隔离 |
| T8（bundle 降级链路） | Task 4（bundle/dist 产物） | bundle 标记提取、`dist/code.host.js` 再生成 |

**修订循环标准流程**：
1. 改 `src/`（或 `bundle.js`）→ 跑 `node --test`（工作目录 `plugins/auto-model-switch`，**全量 42 通过 / 0 失败**）→ 有需要则 `node bundle.js` 重新生成 dist；
2. `cordis_define(kind: existing)` + `cordis_run(mode: update)` 更新插件；
3. 重跑失败用例 + 其依赖用例（如 T2 失败重跑 T1→T2；T8 失败重跑 T8 全链路）；
4. 全部绿 → 进入下一用例；连续 3 轮同一用例失败 → 暂停执行，回写任务报告记录阻塞点。

---

## 8. 产物与收尾

- **运行期产物** `verification/header-events.jsonl` 为验证数据，**不提交 git**（本任务按 brief 不修改仓库其它文件，故仅此处声明：提交时勿 `git add` 该文件；如需长久忽略，可自行在 `.gitignore` 追加 `verification/header-events.jsonl`）。
- 验收完成后：把本手册 §6 记录表（实际观测行）与 `header-events.jsonl`（或 /export 解析结果）归档进任务报告。
- 最终交付：`observer/observer.bundle.js` + `verification/README.md` 提交；`dist/code.host.js` 已在 Task 4 提交。
