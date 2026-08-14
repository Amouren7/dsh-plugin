# DSH 项目级指令（Deepseek Project）

> 本文件为本项目（D:\Deepseek Project\auto-model-switch）的规则文件，DSH 会话自动加载。
> 全局规则见 `~/.dsh/AGENTS.md`，此处只放本项目特定规则。

## 工作流程习惯（用户约定，必须遵守）

### 1. 初次计划类文档 → 多 agent 专家评审（审查可并行）

任何初次产出的计划类文档（设计文档 / 实现计划 / 方案 / 任务书等），
在进入下一步之前必须：

1. 调用**多名合适的 agent 角色**审查文档（结合需求选角，如：架构师、
   源码事实核查员、测试/现实核查员等；可从 `agency-agents` 角色库选取）；
2. 汇总所有评审意见，呈现给用户；
3. 按意见修改文档，用户确认后才进入下一步。

**审查/评审类工作可以并行派发**（多个评审 agent 同时进行）。

### 2. 执行阶段 → 串行多 agent 派发

实际执行（写代码、改代码、跑测试、工程实施等）必须**串行**派发：
一个 subagent 完成并确认结果后，才派发下一个，不并行。

### 3. 适用范围

- 每次产出新的初次计划类文档都要执行第 1 条（不是只做一次）；
- 评审意见的采纳以用户确认为准。

## 项目说明

- 当前项目：DSH 自动模型切换插件（auto-model-switch）
- 项目主页：`README.md`（结构地图、核心机制、使用与验证状态）
- 设计文档：`docs/superpowers/specs/`
- 实现计划：`docs/superpowers/plans/`
- 插件本体：`plugins/auto-model-switch/`（src/ 三模块 + test/ 42 用例 + verification/ 验证包）
- 实现形态：已固化安装至 DSH web profile（cordis.patch.yml + node_modules file: 链接，全局生效）
