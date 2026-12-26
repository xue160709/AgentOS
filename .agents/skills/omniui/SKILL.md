---
name: omniui
description: 为网站或桌面应用生成类 MDX 界面目录、llms.txt 和跨页搜索，接入或升级 OmniUI React SDK 与 AI Bridge。用于维护 ASR 导航纠错词表、优化界面上下文、排查语音误指、确认与回执，核验语音直达覆盖率。
---

# OmniUI

从用户要完成的一件事出发，找到真实入口、稳定标识、权限、业务函数和可观察结果。复用现有状态与组件。只做审查时保留项目原状。只读当前任务相关的参考。

| 任务 | 先做什么 |
| --- | --- |
| 生成或更新目录 | 按[界面发现](references/discovery.md)扫描源码，必要时采集界面，核实证明后生成并检查。无需安装 SDK |
| 解释哪些功能可以直达 | 按[覆盖率审计](references/coverage.md)冻结原始清单，分别统计来源、去重能力、执行条件和缺口。先核对[切页副作用](references/coverage.md#页面操作核验) |
| 语音、选区、跨页检索、缩短上下文 | 按[目标与预算](references/selection.md)试一条全局指令和一条依赖选区的指令，运行 `node .agents/skills/omniui/examples/check-selection.mjs` |
| 接入 React、已有助手或升级 SDK | 按[React 接入](references/react.md)查锁文件、实际包与导出，绑定真实动作，核对确认、读回和异步结算 |
| ASR 错词、维护 vocabulary.md | 按[单词表流程](references/vocabulary.md)比较原话与转写，只发布审核后的导航词，复测反例与未见说法 |
| 评估语音、速度或误操作 | 按[语音验收](references/voice-validation.md)分开报告原文、原始转写、反例和真实效果。记录完整请求、回执和就绪耗时 |

## 控制上下文

Node 22+。按实际安装位置调整 `tool`。首次扫描用私有草案路径。已有目录可直接按需读取。外部 AI 从 llms.txt 沿页面链接展开。SDK 每个可信根复用 createDiscovery(read)，本地查找。升级后用实际宿主读路径运行 verifyDiscovery(read)，验证索引、分片和详情均可读。

```sh
tool=.agents/skills/omniui/scripts/cli.mjs
node "$tool" --brief scan --config interface.json src
# 已经构建并生成目录时
node "$tool" overview dist
node "$tool" overview dist 设置
```

草案和明细留在本地。只把本轮需要的摘要或经授权的详情交给模型。省略的候选仍可能匹配，不能据此认定唯一或缩小批量范围。

## 交付前

公开目录负责发现。实际动作由宿主按窗口、账号、权限和版本核验。发声时固定目标，确认时重读，权限未知的写入保持关闭。复测原点击路径、目标变化、取消和重复提交。用项目已有测试与构建核对真实结果，报告未验证部分。独立示例通过只能说明 Skill 可运行。
