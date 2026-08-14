# 集成验证执行指令（给 cordis preset 会话中的 agent）

> 本文件是 Task 5 集成验证的**执行入口**。你在一个 **cordis agent preset** 会话中
> （工具列表里能看到 `cordis_inspect_list` / `cordis_define` / `cordis_run` 等），
> 按以下步骤完成 DSH 自动模型切换插件的集成验证（T1–T10）。
> 唯一操作手册：`plugins/auto-model-switch/verification/README.md`（先完整读一遍）。

## 你的任务

在 `D:\Deepseek Project\auto-model-switch` 工作区中，把自动模型切换插件（动态 Cordis 插件）安装进
当前会话并跑完全部验证用例，产出验收记录。不要修改任何源码（`src/`、`dist/`、
`observer/`、`verification/README.md` 均只读；唯一可写的是 `verification/` 下的
记录文件与 `header-events.jsonl`）。

## 执行步骤

1. **读手册**：read `plugins/auto-model-switch/verification/README.md` 全文。
2. **P0 环境核对（README §1）**：逐项执行 9 项探针并记录。任何一项不符 → 停止，
   报告具体不符项（这是修订循环的输入）。
3. **P1/P2（README §1）**：记录基线；确认模型 id 为 `deepseek-v4-flash` /
   `deepseek-v4-pro`。
4. **安装主插件**：read `plugins/auto-model-switch/dist/code.host.js` 全文 →
   `cordis_define`（新建，`kind: "new"`，前缀建议 `amsw`，`code.host` = 该文件全文）
   → `cordis_run` 激活。冒烟：发一条"请实现用户登录模块"消息，确认路由生效
   （观测通道 README §3，通道 A 或 B）。
5. **安装观测插件**：read `plugins/auto-model-switch/observer/observer.bundle.js`
   全文 → `cordis_define`（新建，`kind: "new"`，前缀建议 `obsv`）→ `cordis_run`
   激活。按 README §3 定档观测通道（A：`verification/header-events.jsonl`；
   B：人工 /export 流程由人类执行）。
6. **T1–T10（README §5）**：按表格逐条执行，每条记录到
   `verification/verification-record.md`（模板见 README §6）。判定要素三条缺一不可：
   事件序列（reason + provider/model）、请求成功（turn 完成无 LLM 错误）、
   切换计数（按 model 字段变化）。
7. **收尾**：任一失败 → 按 README §7 回修映射记录（哪些用例失败、现象、怀疑的
   模块）；全部通过 → 在 `verification/verification-record.md` 顶部写
   `## 结论：PASS（日期）`，并在你的回复中给出：P0 各探针结果、每条用例
   PASS/FAIL、失败项详情。

## 约束

- 动态插件 body 一律从文件全文复制，禁止手改（改了就是验证别的代码）。
- `cordis_define` 新建用 `kind: "new"`；T8 的错误路径版本更新用
  `kind: "existing"` + `cordis_run(mode: "update")`。
- 不要编辑 `cordis.patch.yml`、`settings.yaml` 或任何 DSH 全局配置。
- 不要提交 git（验证记录由人类决定是否提交）。
