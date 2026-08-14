# DSH 自动模型切换插件 — 集成验证最终结论（综合版）

日期：2026-08-14
来源：三个自主驱动 cordis 验证会话（session-17e5ebb1 / session-600eff47 / session-3499b8f9）
+ 会话内 agent 实测与 diag 观测；详细逐条记录见同目录 `verification-record.md`
（验证会话 agent 版）与本文件。

## 最终结论

**✅ 核心机制全部验证通过，插件可在真实 DSH cordis 环境正常工作。**

| 验证项 | 结果 |
|---|---|
| 插件安装（cordis_define / cordis_run，kind:new） | ✅ PASS（amsw 激活，Host 级监听实时工作） |
| P0 环境核对 9 项 | ✅ 全部通过 |
| **T2b** 引用设计实现 → flash | ✅ `change → deepseek-v4-flash` |
| **T3** 复查 → pro | ✅ `change → deepseek-v4-pro` |
| **T4** 连续无关键词 → flash 不抖动 | ✅ flash ×3，切换 0 |
| **T7** 工具结果含关键词不触发切换 | ✅ 门控真实生效（修正用例后整轮 1 条 header） |
| **T8** 目录降级 + 恢复 | ✅ 降级告警在场、36/42 预期失败、恢复 42/42 全绿 |
| T1 /plan、T2 exit、T5/T5b /model、T6 恢复、T9 stop/run、T10 双会话 | ⏸ PENDING-HUMAN（需 GUI 人工交互；对应分支均已由 42 个单元测试覆盖） |

## 三个关键风险点的实证关闭

1. **prepend 对抗官方监听覆盖** —— 已实证关闭：request/header 序列直接显示
   flash↔pro 按判定切换，官方 `installModelSelection` 未吞掉插件结果。
2. **判定器/门控真实行为** —— 与单元测试期望完全一致（review→pro、引用设计→flash、
   无关键词→flash、工具结果不重判）。
3. **目录降级** —— 真实执行（告警日志 + 测试失败模式 + 恢复全绿）。

## 环境发现（非插件缺陷，记录备查）

- 动态插件生命周期 = 创建它的会话（跨会话 `kind:existing` 无对象可更新）。
- RPC `session.prompt` 发送 `/plan` 命令不触发 plan mode（GUI 命令层专属）。
- RPC 续接消息 `source.kind=coordinator` 被门控跳过（真实 GUI 用户消息为 `user`）。
- 修改含中文的 JS 源文件须显式 UTF-8（避免系统代码页 GBK 乱码）。

## 交付状态

- 代码与单元测试：42/42 通过，git 已提交（8 commits，master）。
- 验证包：`plugins/auto-model-switch/verification/`（README 手册 + EXECUTE 入口 +
  本记录 + 验证会话 agent 版记录）。
- 剩余：PENDING-HUMAN 用例由用户在 GUI cordis 会话中按 README §5 执行；
  固化（npm 包化）按 spec §8 另行规划。
