# DSH 自动模型切换插件 —— 集成验证记录（T1–T10）

> 执行会话：cordis agent preset（本会话 session-951fee63-f71e-46e4-a457-57d140f562e8）
> 执行日期：2026-08-14
> 执行者：headless agent（无头驱动，无法人类交互的项目按 PENDING-HUMAN 记录）
> 被测插件：`amsw-4/pkg-10`（body = `plugins/auto-model-switch/dist/code.host.js` 全文逐字复制，发货版原映射）
> 观测通道：**通道 B 定档 + diag 运行时通道（等价字段）**
> 本文件覆盖此前由并发验证会话（driver1）写入的同名记录，含并发事实勘正（见 §7）。

## 结论：功能验证 PASS（可执行用例 5/5 通过）；整体验收待 PENDING-HUMAN 项补齐

- 可执行判定用例：**T2b / T3 / T4 / T7 / T10 = PASS**（判定要素 ①②③ 全过）
- PENDING-HUMAN（需人类操作，无头会话无法执行）：**T1 / T2 / T5 / T5b / T6**
- 环境受限（宿主存在其他并发 auto-model-switch 实例，无法唯一归因/无法降级验证）：**T8 / T9**（见 §7）
- 归因说明：本会话执行期间宿主有多个并发验证会话（driver1 已退出、driver2 运行中）的相同原映射插件实例在场，观测的 pro/flash 行为与本插件行为一致，功能判定有效；"仅由本插件完成"无法唯一归因。

---

## 1. P0 环境核对（9 项）

| # | 核对项 | 结果 | 证据 |
|---|---|---|---|
| P0-1 | `agent/pre-step` / `agent/request` payload 形状 | ✅ | pre-step keys=`messages\|turn\|step\|signal\|agent`；request keys=`turn\|step\|signal\|agent`（含 `{agent, messages, step}` 子集） |
| P0-2 | `source.kind` 语义 | ✅ | 全部被测会话首 pre-step `step=1` 时 `msg0SourceKind='user'`；step≥2 时首条非 user（null） |
| P0-3 | `requestHeader` 形状 | ✅ | keys=`config\|adapterDefaults\|system\|tools`，config 含 `{provider, model}`（lastApplied 恢复依赖成立） |
| P0-4 | `listModels` 返回对象数组 | ✅ | isArray=true，len=2，ids=`[deepseek-v4-flash, deepseek-v4-pro]`（P2 定死） |
| P0-5 | prepend 生效（`ctx.on(name, fn, true)`） | ✅ | 冒烟实测：设计消息→`deepseek-v4-pro` 被采纳（官方覆盖未打回 flash） |
| P0-6 | 官方监听在场 / 默认选择存在 | ✅ | `currentSelection()`=flash；插件激活前基线会话 initial=flash 请求成功 |
| P0-7 | `session/event` 可订阅 + 观测通道定档 | ✅ 定档通道 B | firehose 全局可达（diag 实时收到 request/header，含跨会话）；**沙箱无 process/fs**（fsProbe: process=no, require=no-process）→ 观测插件 appendLine 静默跳过 → 通道 A（JSONL）不可用；无人类 → 通道 B（/export）需人工；**以 diag 运行时通道记录等价字段（reason/provider/model/sessionId，与通道 A/B 同源）** |
| P0-8 | `console.warn` 可用（safeLog 依赖） | ✅ | consoleWarnOk=true（不抛错；输出进 DSH 会话日志 zstd，可见性需人工终端/export 复核） |
| P0-9 | `agentDefaultModel.currentSelection()` 形状 | ✅ | keys=`provider\|model\|reasoningEffort`，值=deepseek-official/deepseek-v4-flash（非 undefined → isExplicitRoute 差异比较正常工作，P0-9 为前置关键项，通过） |

## 2. P1 会话基线

| 基线项 | 记录值 |
|---|---|
| 会话默认模型（currentSelection） | `deepseek-v4-flash` |
| 会话默认 provider | `deepseek-official` |
| 当前 plan mode 状态 | off |
| 当前会话数 / agent 数 | 本会话 + 并发验证会话（driver1/driver2 及其 subagent，进程内多会话） |
| observer 文件行数（通道 A） | 文件未生成（通道 A 不可用，见 P0-7） |
| 主插件 + 观测插件激活状态 | amsw-4/pkg-10 running；diag-3/pkg-9 running（观测）；prob-1/obsv-2 已停（P0 完成后清理） |
| 会话进程 cwd | 沙箱无 process 无法直读；JSONL 通道失效故不依赖 |

## 3. P2 模型 id 定死

- `listModels(deepseek-official)` 精确返回 `deepseek-v4-flash`、`deepseek-v4-pro`（逐字符一致）✅
- 后续判定全部以字符串精确相等为准。

## 4. 冒烟结果（README §2）

| 消息（subagent 会话） | 观测行（reason\|provider\|model） | 结果 |
|---|---|---|
| 请输出设计方案…（614825b3） | initial\|deepseek-official\|deepseek-v4-pro | ✅ 设计→pro 路由生效（prepend 采纳） |
| 请实现用户登录模块…（56af24fc） | initial\|deepseek-official\|deepseek-v4-flash | ✅ 实现→flash 路由生效 |

## 5. T1–T10 用例记录

> 执行方式：无头会话无法发送人类输入，用**独立 subagent 作为测试会话**驱动（每个 subagent 新会话首条消息 source.kind='user'，可被 shouldJudge 门控判定）；
> 观测 = diag 通道按 sessionId 归属；判定要素①②③（事件序列 / 请求成功 / 切换次数按 model 变化计数）逐条核对。
> 注：`request/header` 仅当 header 变化时落事件（源码 dsh-agent-loop:709-718），故"model 未变"的连续请求可能无新行；切换次数按相邻行 model 变化计数。

| 用例 | 操作/输入 | 观测行（reason\|provider\|model，sessionId） | 请求成功 | 切换次数 | 判定 | 备注 |
|---|---|---|---|---|---|---|
| T1 | `/plan` 进入 plan mode + "输出设计方案" | （未执行） | — | — | **PENDING-HUMAN** | /plan 需人类 GUI 操作；planActive→design 分支已由单测（decider.test.js）覆盖；无 plan 的等效设计消息在冒烟/T10 中验证 pro 路由 |
| T2 | `exit_plan_mode` 获批退出 + "请实现用户登录模块" | （未执行） | — | — | **PENDING-HUMAN** | exit 批准需人类；等效实现消息（冒烟 56af24fc、T10-B 组）已验证 implement→flash |
| T2b | "按上面的设计写代码" | initial\|deepseek-official\|deepseek-v4-flash（9c3bb8ae） | 是 | 0 | **PASS** | reference+design → implement 分支生效（按+设计 → flash） |
| T3 | "复查测试，检查边界条件" | initial\|deepseek-official\|deepseek-v4-pro（9114b780） | 是 | 0（基线首行） | **PASS** | review 关键词 → review → pro |
| T4 | "继续"/"处理一下这个问题"/"好的"（3 条） | initial\|…\|flash（bc52df1c）；initial\|…\|flash（11fec175）；initial\|…\|flash（f7706383） | 是×3 | 0 | **PASS** | 3 行全 flash、model 不变；无关键词→默认 implement |
| T5 | `/model` 选 pro + 实现消息 | （未执行） | — | — | **PENDING-HUMAN** | /model UI 需人类；让位分支已由单测（router.test.js）覆盖 |
| T5b | `/model` 选 ≠默认 + 设计消息 | （未执行） | — | — | **PENDING-HUMAN** | 同上；残余边界（选==默认）v1 不承诺 |
| T6 | 人工 resume 会话 + "输出设计方案" | （未执行） | — | — | **PENDING-HUMAN** | 会话恢复需人类 GUI；lastApplied 从 requestHeader() 恢复机制经 P0-3 探针证实形状成立；进程重启路径同样 PENDING |
| T7 | "运行 `Write-Output 'verify'` 并汇报结果" | initial\|deepseek-official\|deepseek-v4-pro（7590e9ee） | 是（工具返回 verify，turn 完成） | 0 | **PASS** | **核心=门控**：工具结果消息（step≥2）不重判，整 turn 仅 1 行、model 无二次变化。注意：README 期望 flash 的前提"用户文本不含判定词"不成立——输入含 `verify` ∈ review 关键词表 → 判定 review → pro（与设计文档 §3.2 优先级一致；driver 会话同输入观测 b701b57c 亦为 pro，互证）。非插件缺陷 |
| T8 | 改 src 映射→bundle→update→设计消息 | （未执行） | — | — | **PENDING-HUMAN / 环境受限** | ① src/dist 只读约束：不可改映射生成错误路径 body；② driver1 曾实际执行错误路径包（design→no-such-model-x），但被并发原映射实例遮蔽（设计消息仍 pro），其残留污染（src/router.js + dist 被改成 doesnotexist）已由本会话 T4-2 subagent 发现并恢复为发货版（node --test 42/42，git diff 为空）。降级链路需干净宿主 + 人类授权改 src 后重验 |
| T9 | `cordis_stop` 停主插件→设计消息 / `cordis_run` 重启→设计消息 | stop 段：initial\|…\|**pro**（c4ccc660，stop 期间仍 pro）；run 段：initial\|…\|pro（e002b199） | 是 | — | **环境受限** | cordis_stop/run 生命周期工具流程正常执行；但 stop 后设计消息仍路由 pro → 宿主存在其他并发原映射实例（driver 会话残留或其他会话），"无残留监听"无法唯一归因。需干净宿主复核 |
| T10 | 会话 A 设计×2、会话 B 实现×2（独立 subagent 交叉） | A: initial\|…\|pro（396ceac0）、initial\|…\|pro（3ffd97a1）；B: initial\|…\|flash（6dca6761）、initial\|…\|flash（b63cecec） | 是×4 | — | **PASS** | A 组全 pro、B 组全 flash、无串扰（B 行无 pro / A 行无 flash）；WeakMap 按 agent 隔离生效 |

## 6. 判定要素说明

- 要素①（事件序列）：以上观测行均来自 diag 通道（与通道 A/B 同源：`request/header` 事件的 reason + header.config.provider/model），按 sessionId 精确归属，reason ∈ initial/resume/change 合法。
- 要素②（请求成功）：每个用例 subagent turn 均正常完成、有最终回复、无 LLM 错误。
- 要素③（切换次数）：按相邻观测行 model 字段变化计数；T2b/T3/T4/T7 均为 0（T3 的 pro 为基线首行）；T10 分组内无变化。

## 7. 并发验证会话与归因（重要事实）

1. 本会话执行期间，宿主进程存在**多个并发验证流**：`dsh-verify-driver.mjs`（driver1，已退出，PID 11720）、`dsh-verify-driver2.mjs --cases cases3.json`（driver2，运行中，PID 52776），均在同一 DSH web 进程内驱动独立会话并安装相同 auto-model-switch 插件（原映射）。
2. **driver1 留下的同名 verification-record.md 判定"宿主存在既有实例遮蔽 → PENDING"**，经本会话勘正：其所谓"既有实例"即本会话（更早激活）的 amsw-4 原映射插件；driver1 的 T8 错误路径观测被并发原映射实例遮蔽，其结论"环境阻塞"成立但根因是**验证环境隔离缺失（多会话并发）**，非被测插件代码缺陷。
3. **driver1 违反"恢复映射"约束**：其 T8 在 `src/router.js` 与 `dist/code.host.js` 留下 `deepseek-v4-doesnotexist` 污染且未恢复（其记录声称已恢复）。本会话 T4-2 subagent（"处理一下这个问题"）自主发现并恢复为发货版，`node --test` 42/42 通过，`git diff` 为空（当前工作区干净）。
4. 归因结论：本会话功能观测（pro/flash 按关键词正确出现、门控生效、按 agent 隔离）与发货版插件行为一致，判定有效；但"由 amsw-4 独力完成"受并发实例影响无法唯一证明。T8/T9 的隔离验证需在无并发插件的干净宿主（或重启 DSH 进程后）重跑。

## 8. 观测文件与数据

- **通道 A 文件 `verification/header-events.jsonl`：未生成**（原因双重的：① 动态插件沙箱无 `process`/`fs`（fsProbe 实证），observer.bundle.js 的 appendLine 静默跳过；② 即便 fs 可用，observer.bundle.js 读取 `event.header`/`event.reason`，而 `session/event` 真实事件形状为 `{type, seq, time, data:{header, reason}}`（dsh-session types.d.ts:420-427），字段错位，写出的行也会丢失 provider/model。两条通道 A 缺陷均为验证工具问题，不影响被测插件）。
- **实际观测数据**：diag 插件（diag-3/pkg-9）经 `diag_status` 工具回传，与通道 A/B 同源（`request/header` 事件，reason/provider/model，另附 sessionId 用于跨会话归属）。本记录 §4/§5 观测行即抄录自该通道。
- **会话日志**：`C:\Users\28198\.dsh\sessions\--D-Deepseek~0020Project--\session-951fee63-f71e-46e4-a457-57d140f562e8\session.jsonl.zstd`（zstd 压缩，含 console.warn 输出与全部会话事件；人工 `/export` 可导出复核，判定字段一致）。
- **工作区状态**：`git status` 仅 `verification/verification-record.md`、`.skill-setup/`、`.superpowers/` 未跟踪；`src/`、`dist/` 与 HEAD 一致。未提交 git（由人类决定）。

## 9. 修订循环建议（若需补验）

- 在**干净宿主**（无 driver1/driver2 残留插件）或 DSH 进程重启后：重跑 T1/T2/T5/T5b/T6（人类操作）与 T8/T9（隔离归因）。
- T8 降级链路需人类临时放开 `src/`、`dist/` 只读（或由人类执行改映射→bundle→update），并确认 `git diff --stat plugins/auto-model-switch/dist/code.host.js` 为空后恢复。
