import { randomUUID } from 'node:crypto'
import type { ClaudeChatEvent, ClaudePermissionResponsePayload } from '../src/claude-chat-types'
import type {
  AgentBackendPermissionDecision, AgentBackendPermissionRequest, AgentBackendUserQuestionRequest,
} from './agent-backends/types'

type Owner = {
  requestId: string
  threadId: string
  abortController: AbortController
  cancelled: boolean
  terminal?: boolean
}
type Pending = {
  requestId: string
  input: Record<string, unknown>
  finish: (decision: AgentBackendPermissionDecision, withdrawn?: boolean) => void
}

/** 一个提问或审批只对应一项等待。工具撤回、用户作答和整轮停止只结算一次。 */
export class RunnerPrompts {
  private readonly entries = new Map<string, Pending>()
  constructor(private readonly emit: (event: ClaudeChatEvent) => void) {}

  get size() { return this.entries.size }

  ask(owner: Owner, request: AgentBackendPermissionRequest | AgentBackendUserQuestionRequest) {
    const { requestId, threadId } = owner
    const signal = request.signal
    if (owner.cancelled || owner.terminal || owner.abortController.signal.aborted || signal?.aborted) {
      return Promise.resolve<AgentBackendPermissionDecision>({ behavior: 'deny', message: 'Request cancelled.' })
    }
    const permissionRequestId = randomUUID()
    const toolUseId = request.toolUseId || 'permission-' + permissionRequestId
    const base = { requestId, threadId, permissionRequestId, toolUseId }
    const question = 'questions' in request
    const activityId = 'activity-' + requestId + (question ? '-ask-user-question-' : '-permission-request-') + permissionRequestId
    const title = question ? '等待用户输入' : '等待权限确认'
    return new Promise<AgentBackendPermissionDecision>(resolve => {
      const withdraw = () => finish({ behavior: 'deny', message: 'Request cancelled.' }, true)
      const finish = (decision: AgentBackendPermissionDecision, withdrawn = false) => {
        if (!this.entries.delete(permissionRequestId)) return
        signal?.removeEventListener('abort', withdraw)
        resolve(decision)
        if (owner.cancelled || owner.terminal || owner.abortController.signal.aborted) return
        const detail = withdrawn ? '工具已撤回请求' : decision.behavior === 'deny' ? decision.message :
          question ? '已收到用户回答' : '已允许'
        this.emit({type:'agent_activity',requestId,threadId,activityId,title,detail,status:'info'})
        if (decision.behavior === 'allow') {
          this.emit({type:'tool_update',requestId,threadId,toolUseId,permissionOnly:true,detail})
        } else {
          this.emit({type:'tool_done',...base,permissionOnly:true,status:withdrawn ? 'cancelled' : 'denied',detail})
        }
      }
      this.entries.set(permissionRequestId, { requestId, input:request.input, finish })
      signal?.addEventListener('abort', withdraw, {once:true})
      if (question) {
        this.emit({type:'ask_user_question',...base,questions:request.questions})
      } else {
        const { toolName, title, displayName, description, inputPreview } = request
        this.emit({type:'permission_request',...base,toolName,title,displayName,description,inputPreview})
      }
      if (this.entries.has(permissionRequestId)) this.emit({
        type:'agent_activity',requestId,threadId,activityId,title,status:'running',
        detail:question ? request.questions.length + ' 个问题' : request.displayName,
      })
    })
  }

  answer(payload: ClaudePermissionResponsePayload) {
    const pending = this.entries.get(payload.permissionRequestId)
    if (!pending) return
    pending.finish(payload.behavior === 'allow'
      ? {behavior:'allow',updatedInput:payload.updatedInput ?? pending.input}
      : {behavior:'deny',message:payload.message || '用户已拒绝'})
  }

  denyAll(requestId: string, message: string) {
    for (const pending of this.entries.values()) {
      if (pending.requestId === requestId) pending.finish({behavior:'deny',message})
    }
  }
}
