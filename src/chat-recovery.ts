import type { ProjectChatError } from './project-chat-contract'

export const claudeVersionHint = '当前 Claude Code 版本不支持所需功能。请在「模型与工具」中更新，或在高级设置中指定新版程序。'

export type SubmitNotice = { message: string; setup?: boolean; preserveEdit?: boolean; conflictingDraft?: string }
export type EditOptions = { origin?: import('./chat-preflight').EditOrigin; toDraft?: boolean; replaceDraft?: string }
export type EditMessageHandler = (messageId: string, text: string, options?: EditOptions) => void | Promise<boolean | SubmitNotice | void>

// A lost reply does not tell us whether the tool started. Only explicit
// preflight decisions can tell the user that sending was blocked.
export function submissionNotice(error: Pick<ProjectChatError, 'code' | 'message'> | undefined, locale: string): SubmitNotice {
  const tr = (zh: string, en: string) => locale === 'en' ? en : zh
  switch (error?.code) {
    case 'thread-busy':
      if (error.message === 'Runtime development is ending.') return { message: tr(
        '正在结束修改，消息未发出。请先复制输入的内容，重新打开修改窗口后再发送。',
        'Editing is closing. Copy your text, then reopen the editor to send it.') }
      return { message: tr('这条消息还没发出。请等待当前回复结束，再点发送。', 'This message was not sent. Wait for the current reply, then send again.') }
    case 'project-path-missing':
    case 'runtime-root-invalid':
      return { message: tr('找不到项目文件夹。请重新连接文件夹后再发送。', 'Reconnect the project folder before sending again.') }
    case 'thread-not-found':
    case 'project-not-found':
      return { message: tr('找不到这段对话。请先复制输入的内容，再重新选择项目或新建对话。', 'Copy your text, then reopen the project or start a new conversation.') }
    case 'runtime-scope-stale':
    case 'runtime-scope-unavailable':
    case 'stale-revision':
    case 'sender-not-authorized':
      return { message: tr('对话已变更。请先复制输入的内容，在原窗口重新打开对话并核对助手。', 'Copy your text, reopen this conversation in the original window and check the selected assistant.') }
    case 'chat-save-failed':
      return { message: tr('这次对话未能保存。请先复制需要的内容，检查磁盘空间，并核对已完成的操作。', 'This conversation could not be saved. Copy what you need, check disk space and review completed actions.') }
    case 'invalid-argument': {
      const detail = error.message.trim()
      if (/对话记录已变更/.test(detail)) return { preserveEdit: true, message: tr('对话记录已变更，原文已保留。你可以把修改转到草稿，核对后再发送。',
        'The conversation changed. Move your edits to the draft and review the new messages before sending.') }
      if (/正在检查登录|正在安装或更新/.test(detail)) {
        return { message: tr('工具还在准备中。请等待检查或更新结束，再点发送。', 'Wait for the tool check or update to finish, then send again.') }
      }
      if (/已停用或移除|配置已更改/.test(detail)) return {
        message: tr('模型设置已变更。请重新选择可用模型后再发送。', 'The model settings changed. Select an available model before sending again.'),
        setup: true,
      }
      if (/登录|未安装|未启用|未配置|已停用|安装路径|安装位置|可执行文件|连接失败|握手失败|invalid SDK profile|sign in|not installed|not configured|login required/i.test(detail)) {
        const reason = /登录|sign in|login required/i.test(detail)
          ? tr('需要重新登录。请在设置中登录所选工具，再回来发送。', 'Sign in to the selected tool in settings, then send again.')
          : tr('所选工具还没准备好。请在设置里检查安装和连接，再回来发送。', 'Check installation and connection for the selected tool in settings, then send again.')
        return { message: reason, setup: true }
      }
      if (/助手.*变更|线程模型已变更/.test(detail)) return {
        message: tr('助手或模型已变更，消息未发送。请核对当前选择后再发送。', 'The assistant or model changed. Check your selection before sending again.'),
      }
      // Only show short, actionable local guidance. Never echo an IPC exception, path or stack trace.
      if (locale !== 'en' && detail.length <= 160 && /[\u4e00-\u9fff]/.test(detail) && !/[\r\n/\\]/.test(detail)) return { message: detail }
      return { message: tr('这条消息还没发出。请核对助手、模型和附件后再发送。', 'Check the assistant, model and attachments before sending again.') }
    }
    default:
      return { message: tr('暂时无法确认是否发出。请先查看对话记录和已完成的操作，避免重复发送。',
        'Delivery is unconfirmed. Check conversation history and completed actions before retrying.') }
  }
}

/** Never expose raw CLI stderr, IPC paths or a stack in the transcript.
 * Keep the machine code separate so expired conversations still lose their binding.
 */
export function runFailure(code: string, detail: string, locale: string) {
  const tr = (zh: string, en: string) => locale === 'en' ? en : zh
  if ((code === 'sdk_error' || code === 'cli_error') && detail.includes('No conversation found with session ID')) code = 'session_missing'
  if (code === 'cli_version_unsupported') return {code, message:tr(claudeVersionHint,
    'Update Claude Code in Models & Tools, or select a newer executable in advanced settings.')}
  if (code === 'session_missing') return { code, message: tr(
    '原会话已不可用。请核对当前助手和已完成的操作，确认后再发送。', 'This session is unavailable. Check the selected assistant and completed actions before sending again.') }
  if (!['runner_error','cli_error','sdk_error','cli_start_failed','runner_incomplete','backend_disabled'].includes(code)) return {code, message:detail}
  if (code === 'runner_error' && /^(当前对话已隔离|请使用支持图片|指定资料无法读取|当前没有可压缩|项目文件夹已断开|图片和附件合计|请在 \/goal )/.test(detail)
    && detail.length < 160 && !/[\r\n]/.test(detail)) return { code, message:detail }
  if (/检查(?:工具安装|版本)和登录状态/.test(detail)) return {code, message:tr(
    '工具提前退出。请在「模型与工具」里检查安装版本和登录状态，并核对已完成的操作。',
    'The tool closed early. Check its version and sign-in status in Models & Tools, and review completed actions.')}
  if (/unauthori[sz]ed|authentication (?:failed|required)|not (?:logged|signed) in|login required|\b401\b|请(?:先|重新|先重新)?登录|尚未登录|登录(?:状态|已)?失效/i.test(detail)) {
    return { code, message:tr('工具需要重新登录。请在「模型与工具」里登录，核对已完成的操作后再发送。', 'Sign in again in Models & Tools, then check completed actions before resending.') }
  }
  if (code === 'cli_start_failed' || code === 'backend_disabled' || /\bENOENT\b|未安装|找不到可执行/.test(detail)) {
    return { code, message:tr('工具无法启动。请在「模型与工具」里检查安装和启用状态，或手动换一个可用的工具。', 'Check installation and availability in Models & Tools or choose another tool.') }
  }
  if (/\b429\b|too many requests|rate.limit|限流|请求过于频繁/i.test(detail)) {
    return {code,message:tr('请求太频繁，回复已中断。请先核对已有结果，稍后再试。','Too many requests. Check the existing output and try again later.')}
  }
  if (/time[ -]?out|timed out|ETIMEDOUT|ECONN|ENOTFOUND|network|offline|超时|断网/i.test(detail)) {
    return {code,message:tr('连接中断或等待超时。请检查网络，核对已完成的操作，再决定是否重发。','The connection failed or timed out. Check your network and completed actions before retrying.')}
  }
  if (/max_tokens|length limit|达到.*上限|回复达到|输出超出|长度限制/i.test(detail)) {
    return {code,message:tr('回复达到长度上限。请先查看已有内容，需要时请助手从中断处继续。','The reply reached its length limit. Review the partial answer and ask the assistant to continue if needed.')}
  }
  return {code,message:tr('工具没能完成回复。请先查看已有内容和已完成的操作，再决定是否重发。','The tool stopped before finishing. Check the partial answer and any completed actions before retrying.')}
}
