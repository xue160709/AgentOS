---
change_id: chg-20261222-omni-sdk-030
revision: 1
change_type: technical
status: verified
confirmation_source: explicit_user_statement
aligned_at: 2026-12-22T08:39:57+08:00
verify_policy: blocking
verify_debt: none
impl_commit: be7edab98d7dc48d1f4fa85c4ecefecf1daa1f48
verify_commit: be7edab98d7dc48d1f4fa85c4ecefecf1daa1f48
base_commit: 5daef553240e787c61f8557819be3b93c73d8f1b
verified_at: 2026-12-22
outcome: 独立正式复验 10 项场景、5 项设计约束全部通过
---

# AgentOS 接入 OmniUI SDK 0.3.0

## 决策和范围

按用户委托在当前项目接入已发布的 0.3.0，沿用既有模型调用、业务函数、手动提交和独立验收通过再归档的要求。针对窗口来源、迟到语音、确认、参数、异步和恢复做适用的修复。项目已有命令逐条处理，不新增语音批写、协作撤销、自动批准或持久录音。未接入的 SDK 能力以隔离样本检验边界。

## 完成定义

按[场景](ExampleMapping.md)独立验证固定版本，保留语音历史预期、真实双窗口、聊天授权、执行结果和设备未测边界。无待决项。

## 交付结果

已接入正式 npm 0.3.0。保留原有模型及执行路径，主窗口在录音、确认和写入阶段核对目标。首次验收发现服务配置变更后旧批准仍能执行，已修复并按原范围重新独立验收。详见[验收记录](verification.md)和[窗口示例](view.html)。本次没有安装或对外发布。
