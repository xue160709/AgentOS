# 从一句话添加 Bot

在「Bot 管理 → 添加」输入「帮我创建一个专门检查周报中数据和结论的助手」，点「帮我起草」。空表单直接预填。已有内容或生成期间手改过表单时，先核对预览，再决定是否替换。起草会把需求和表单三项文字交给当前项目模型，无项目时使用默认模型。模型偏好、权限、聊天和记忆不作为草稿字段发送。只有点击「添加 Bot」才保存。

普通聊天可以直接描述需求，也可输入 `/bot-draft 帮我创建一个周报审稿人`。宿主向普通聊天注入内置技能说明，模型自行判断自然语言意图。只有已完成的独立 bot-draft 代码块才会显示「在添加页打开」。旧消息仍可打开为新草稿。无法解析时保留原文。

## 在项目应用中嵌入

使用 api 2，声明 agent 权限。原生和 Web 共用 ChatPanel。先用 agent.capabilities() 检查 skills 中有 bot-draft 且 features 包含 openBotDraft。用户每次发起新需求时生成唯一的 requestKey，同一需求的重渲染保持不变。

```tsx
import { agent } from '@agentos/sdk'
import { ChatPanel } from '@agentos/ui'

export function DraftPanel({ requestKey, text, report }: {
  requestKey: string
  text: string
  report: (message: string) => void
}) {
  return <ChatPanel mode="direct" title="起草 Bot"
    input={{ key: requestKey, kind: 'skill', skill: 'bot-draft', text }}
    actions={['followup', 'use', 'stop', 'retry']}
    onResult={async raw => {
      try {
        const accepted = await agent.openBotDraft(JSON.parse(raw))
        report(accepted ? '已请求在主窗口核对，请在那里确认添加。' : '已取消。')
      } catch {
        report('无法打开添加页，请检查权限和草稿内容。')
      }
    }} />
}
```

ChatPanel 只在用户采用有效草稿后回传三字段 JSON。追问使用上一轮结果和新要求，合并后受 SDK 的 8000 字符输入限制。无界面调用可用 agent.run({key, kind:'skill', skill:'bot-draft', text})，通过 agent.get 读取完成结果。若要回写应用内已有对象，还需按 SDK 规则核对最新轮次与 subject 版本。

agent.openBotDraft 仅接受 name、role、instructions，长度上限分别为 40、120、8000。宿主先请求用户同意，返回 true 表示已发送打开请求。存在正在编辑的 Bot 时，待该窗口关闭再展示新草稿。应用无法通过此接口保存或覆盖 Bot。

独立分发文件见 [SKILL.md](bot-draft/SKILL.md)。桌面包使用 electron/bot-draft-skill.ts，修改时同步两处，electron/bot-manager.test.mjs 会比对内容。
