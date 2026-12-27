import { Assistant, type AssistantHost, type History } from './assistant'
import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { ChatModelPick } from '../../src/claude-chat-types'
import type { WxAction, WxLine, WxState } from '../../src/weixin'
import { attachment, download, upload, type Attachment, type SelectedFile } from './media'
import { Notices, type NoticeData } from './notices'
import type { AnswerProjectPromptInput } from '../../src/project-chat-contract'
import type { MessageItem } from './tencent/types'
import { apiGetFetch, getConfig, sendTyping, apiPostFetch, getUpdates, sendMessage } from './tencent/api'
import { MessageItemType, MessageState, MessageType, type WeixinMessage } from './tencent/types'

const origin = 'https://ilinkai.weixin.qq.com'
export type Account = NoticeData & History & { assistantHome?: string; context?: string; baseUrl: string; token: string; owner: string; cursor: string; seen: string[] }
type Host = {
  assistant?: AssistantHost
  choose?(screenshot: boolean, signal: AbortSignal): Promise<SelectedFile[]>
  saveFile?(name: string, read: () => Promise<Buffer>, signal: AbortSignal): Promise<boolean>
  respond?(input: AnswerProjectPromptInput, signal: AbortSignal): Promise<boolean>
  save(account?: Account): void
  read(): Account | undefined
  change(state: WxState): void
  resolve(pick?: ChatModelPick): ChatModelPick | undefined
  answer(pick: ChatModelPick, prompt: string, signal: AbortSignal): Promise<string>
}

function trustedOrigin(value: string) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.weixin.qq.com') || url.port || url.username || url.password) throw Error()
  return url.origin
}

export class WeixinService {
  private state: WxState = { status: 'idle', lines: [] }
  private controller = new AbortController()
  private loginHost = origin
  private initialized = false
  private code = ''
  private queue = Promise.resolve()
  private preferred?: ChatModelPick
  private assistant?: Assistant
  private conversationStart?: WxLine
  private account?: Account
  private attachments = new Map<string, Attachment>()
  private timer?: NodeJS.Timeout
  notices?: Notices
  private outbox = Promise.resolve()


  constructor(private host: Host) {}

  private update(patch: Partial<WxState>) {
    this.state = { ...this.state, ...patch }
    this.host.change(this.state)
  }

  stop() {
    this.assistant?.stop()
    this.assistant = undefined
    this.conversationStart = undefined
    this.notices?.clearQuestions()
    clearInterval(this.timer)
    this.notices = undefined
    this.attachments.clear()
    this.outbox = Promise.resolve()
    this.controller.abort()
    this.controller = new AbortController()
    this.queue = Promise.resolve()
    this.account = undefined
    this.code = ''
    this.loginHost = origin
  }

  private disconnect(status: WxState['status']) {
    this.stop()
    try { this.host.save() } catch { status = 'storage' }
    this.update({ status, qr: undefined, lines: [], busy: false, canPush: false, prefs: {}, feedback: undefined, transfer: false })
  }

  handle(action: WxAction) {
    if (!this.initialized && action.type !== 'logout') {
      this.initialized = true
      if (action.type === 'model') this.preferred = action.pick
      try {
        const saved = this.host.read()
        if (saved) this.connect(saved)
      } catch { this.update({ status: 'storage' }) }
    }
    switch (action.type) {
      case 'prefs': {
        const account = this.account
        if (!account) throw Error()
        const { tasks, daily, questions, time } = action.prefs
        const next = { assistantMode: action.prefs.assistantMode === true, tasks: tasks === true, daily: daily === true, questions: questions === true,
          time: time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : '20:00' }
        const assistantHome = this.assistantHome()
        this.host.save({ ...account, assistantHome, prefs: next })
        account.assistantHome = assistantHome
        account.prefs = next
        this.configureAssistant(account)
        if (!next.questions) this.notices?.clearQuestions()
        this.update({ prefs: next, feedback: undefined })
        break
      }
      case 'files':
      case 'screenshot':
      case 'push':
      case 'save':
        if (!this.account || this.state.transfer) throw Error()
        void this.transfer(action, this.account, this.controller.signal)
        break
      case 'model': {
        this.preferred = action.pick
        this.update({ model: this.host.resolve(action.pick) })
        break
      }
      case 'logout': this.disconnect('idle'); break
      case 'refresh':
      case 'login':
        if (!this.account && (action.type === 'refresh' || this.state.status === 'idle')) {
          this.stop()
          this.update({ status: 'loading', qr: undefined })
          void this.login(this.controller.signal)
        }
        break
      case 'pin':
        if (this.state.status === 'pin' && /^\d{1,10}$/.test(action.text)) {
          this.update({ status: 'scanned' })
          void this.login(this.controller.signal, action.text)
        }
        break
      case 'send':
        if (!this.account || !action.text.trim() || action.text.length > 8000) throw Error('Unavailable')
        void this.enqueue(action.text.trim())
        break
    }
    return this.state
  }

  private async login(signal: AbortSignal, pin?: string) {
    try {
      if (!this.code) {
        const data = JSON.parse(await apiPostFetch({ baseUrl: origin, endpoint: 'ilink/bot/get_bot_qrcode?bot_type=3',
          label: 'qr', body: JSON.stringify({ local_token_list: [] }), timeoutMs: 15000, abortSignal: signal }))
        if (signal.aborted) return
        if (!data.qrcode || !data.qrcode_img_content) throw Error()
        this.code = data.qrcode
        this.update({ status: 'waiting', qr: data.qrcode_img_content })
      }
      while (!signal.aborted) {
        const endpoint = 'ilink/bot/get_qrcode_status?qrcode=' + encodeURIComponent(this.code) + (pin ? '&verify_code=' + pin : '')
        let data
        try {
          data = JSON.parse(await apiGetFetch({ baseUrl: this.loginHost, endpoint, timeoutMs: 35000, label: 'status' }))
        } catch (e) {
          if (e instanceof Error && e.name === 'AbortError') continue
          throw e
        }
        if (signal.aborted) return
        if (data.status === 'scaned') pin = undefined
        switch (data.status) {
          case 'wait': break
          case 'scaned_but_redirect':
            this.loginHost = trustedOrigin('https://' + data.redirect_host)
            this.update({ status: 'scanned' })
            break
          case 'scaned': this.update({ status: 'scanned' }); break
          case 'confirmed_but_need_verifycode':
          case 'need_verifycode': return this.update({ status: 'pin' })
          case 'expired': return this.update({ status: 'expired', qr: undefined })
          case 'binded_redirect': return this.update({ status: 'bound', qr: undefined })
          case 'confirmed': {
            if (!data.bot_token || !data.ilink_user_id || !data.ilink_bot_id) throw Error()
            const account = { baseUrl: trustedOrigin(data.baseurl || this.loginHost), token: data.bot_token,
              owner: data.ilink_user_id, cursor: '', seen: [] }
            try { this.host.save(account) } catch { return this.update({ status: 'storage', qr: undefined }) }
            return this.connect(account)
          }
          default: throw Error()
        }
        await delay(1000, undefined, { signal })
      }
    } catch { if (!signal.aborted) this.update({ status: 'error', qr: undefined }) }
  }

  private assistantHome() {
    const home = this.host.assistant?.home
    return home && createHash('sha256').update(home).digest('hex')
  }

  private configureAssistant(account: Account) {
    if (!account.prefs?.assistantMode) {
      this.assistant?.stop()
      this.assistant = undefined
    } else if (this.host.assistant) {
      this.assistant ??= new Assistant(this.host.assistant, account, () => {
        if (this.account !== account) throw Error('expired')
        this.host.save(account)
      })
    }
  }

  private connect(account: Account) {
    account.baseUrl = trustedOrigin(account.baseUrl)
    if (account.assistantHome && account.assistantHome !== this.assistantHome()) {
      account.prefs = {...account.prefs,assistantMode:false}
      delete account.jobs
    }
    this.account = account
    this.configureAssistant(account)
    this.code = ''
    this.update({ status: 'online', qr: undefined, canPush: !!account.context, prefs: account.prefs ?? {}, feedback: undefined })
    const signal = this.controller.signal
    this.notices = new Notices(account, () => {
      try { this.host.save(account) } catch { this.update({ feedback: 'failure' }) }
    }, (text, key, stillPending) => {
      void this.serial(async () => {
        if (signal.aborted || !account.prefs?.[key] || (stillPending && !stillPending())) return
        try {
          await this.pushText(account, text, signal)
          if (!signal.aborted) this.append({ role: 'notice', text })
        } catch {
          if (!signal.aborted) this.append({ role: 'notice', text, failed: 'delivery' })
        }
      })
    }, async input => !signal.aborted && !!account.prefs?.questions && !!(await this.host.respond?.(input, signal)))
    this.timer = setInterval(() => this.notices?.tick(), 30000)
    this.timer.unref()
    void this.poll(account, this.controller.signal)
  }

  private async poll(account: Account, signal: AbortSignal) {
    let wait = 1000
    while (!signal.aborted) {
      try {
        const batch = await getUpdates({ baseUrl: account.baseUrl, token: account.token, get_updates_buf: account.cursor, abortSignal: signal })
        if (signal.aborted) return
        if (batch.errcode === -14 || batch.ret === -14) return this.disconnect('expired')
        if (batch.errcode || batch.ret) throw Error()
        if (this.state.status !== 'online') this.update({ status: 'online' })
        wait = 1000
        let changed = false
        for (const msg of batch.msgs ?? []) {
          if (signal.aborted) return
          if (!accepted(account, msg)) continue
          const text = incoming(account, msg)
          const files = (msg.item_list ?? []).flatMap(item => {
            const file = attachment(item)
            if (!file) return []
            const id = randomUUID()
            this.attachments.set(id, file)
            return [{ id, name: file.name }]
          })
          if (!text && !files.length) continue
          account.seen = [...account.seen.slice(-255), msg.message_id ?? String(msg.seq)]
          changed = true
          account.context = msg.context_token
          this.update({ canPush: true, feedback: undefined })
          if (text) await this.enqueue(text, msg.context_token, files)
          else this.append({ role: 'phone', text: '', files })
        }
        if (signal.aborted) return
        if (batch.get_updates_buf && batch.get_updates_buf !== account.cursor) {
          account.cursor = batch.get_updates_buf
          changed = true
        }
        if (changed) {
          try { this.host.save(account) } catch {
            this.stop()
            return this.update({ status: 'storage', lines: [], canPush: false, prefs: {}, transfer: false, busy: false })
          }
        }
      } catch {
        if (signal.aborted) return
        this.update({ status: 'reconnecting' })
        await delay(wait, undefined, { signal }).catch(() => {})
        wait = Math.min(30000, wait * 2)
      }
    }
  }

  private append(line: WxLine) {
    const lines = [...this.state.lines, line]
    if (lines.length > 100) for (const f of lines.shift()?.files ?? []) this.attachments.delete(f.id)
    this.update({ lines })
  }

  private serial(run: () => Promise<void>) {
    const job = this.outbox.then(run)
    this.outbox = job.catch(() => {})
    return job
  }

  private async post(account: Account, item: MessageItem, signal: AbortSignal, context = account.context) {
    signal.throwIfAborted()
    if (!context) throw Error('missing')
    await sendMessage({ baseUrl: account.baseUrl, token: account.token, abortSignal: signal, body: { msg: {
      from_user_id: '', to_user_id: account.owner, client_id: randomUUID(), context_token: context,
      message_type: MessageType.BOT, message_state: MessageState.FINISH, item_list: [item],
    } } })
  }

  private async pushText(account: Account, text: string, signal: AbortSignal, context = account.context) {
    const chars = Array.from(text)
    for (let i = 0; i < chars.length; i += 1000) {
      await this.post(account, { type: MessageItemType.TEXT, text_item: { text: chars.slice(i, i+1000).join('') } }, signal, context)
    }
  }

  private async transfer(action: Extract<WxAction, {type:'push'|'save'|'files'|'screenshot'}>, account: Account, signal: AbortSignal) {
    this.update({ transfer: true, feedback: undefined })
    let feedback: WxState['feedback']
    try {
      if (action.type === 'save') {
        const file = this.attachments.get(action.id)
        if (!file || !this.host.saveFile) throw Error('download')
        if (await this.host.saveFile(file.name, () => download(file, signal), signal)) feedback = 'saved'
        return
      }
      if (!account.context) throw Error('missing')
      if (action.type === 'push') {
        const text = action.text.trim()
        if (!text || text.length > 100000) throw Error('size')
        await this.serial(() => this.pushText(account, text, signal))
        if (!signal.aborted) this.append({ role: 'outbound', text })
      } else {
        const files = await this.host.choose!(action.type === 'screenshot', signal)
        if (!files.length) return
        for (const file of files) {
          signal.throwIfAborted()
          const item = await upload(file, account.owner, { baseUrl:account.baseUrl, token:account.token, abortSignal:signal })
          await this.serial(() => this.post(account, item, signal))
          if (!signal.aborted) this.append({ role:'outbound', text:file.name })
        }
      }
      feedback = 'sent'
    } catch (e) {
      const code = e instanceof Error ? e.message : ''
      feedback = code === 'size' || code === 'clipboard' || code === 'missing' ? code :
        action.type === 'save' ? 'download' : 'delivery'
    } finally {
      if (!signal.aborted) this.update({ transfer:false, feedback })
    }
  }

  private async typing(account: Account, contextToken: string, signal: AbortSignal) {
    const opts = { baseUrl:account.baseUrl, token:account.token, abortSignal:signal, timeoutMs:3000 }
    const { typing_ticket } = await getConfig({ ...opts, ilinkUserId: account.owner, contextToken })
    if (!typing_ticket || signal.aborted) return
    const set = (status: number) => sendTyping({ ...opts, body:{ ilink_user_id: account.owner, typing_ticket, status } })
    await set(1)
    return () => { if (!signal.aborted) void set(2).catch(()=>{}) }
  }

  private enqueue(text: string, context?: string, files?: WxLine['files']) {
    const { signal } = this.controller
    const account = this.account!
    const preferred = this.preferred
    this.queue = this.queue.then(async () => {
      if (signal.aborted) return
      if (text === '/new' && !files?.length) {
        this.assistant?.newConversation()
        const notice: WxLine = { role: 'notice', text: '已新建对话。之前的聊天不会带入，已启动的任务继续运行。' }
        this.conversationStart = notice
        if (context) {
          try { await this.serial(() => this.pushText(account, notice.text, signal, context)) }
          catch { notice.failed = 'delivery' }
        }
        if (!signal.aborted) this.append(notice)
        return
      }
      const choice = context ? await this.notices?.respond(text) : undefined
      if (signal.aborted) return
      if (choice) {
        const notice: WxLine = { role:'notice', text:choice }
        try { await this.serial(()=>this.pushText(account, choice, signal, context)) } catch { notice.failed='delivery' }
        if (!signal.aborted) this.append(notice)
        return
      }
      this.append({ role: context ? 'phone' : 'desktop', text, files })
      const assistant = this.assistant
      if (context && assistant) {
        const ask = async (prompt:string, current:AbortSignal) => {
          const pick = this.host.resolve(preferred)
          if (!pick) throw Error('model')
          return this.host.answer(pick,prompt,current)
        }
        const delivery = AbortSignal.any([signal,assistant.signal])
        void assistant.receive(text,ask,(result,file)=>this.serial(async ()=>{
          const check = () => {
            if (signal.aborted || this.assistant !== assistant || account !== this.account) throw Error('expired')
          }
          check()
          if (file) {
            const item = await upload(file,account.owner,{baseUrl:account.baseUrl,token:account.token,abortSignal:delivery})
            check()
            await this.post(account,item,delivery,context)
            check()
            this.append({role:'outbound',text:file.name})
          }
          await this.pushText(account,result,delivery,context)
          check()
          this.append({role:'notice',text:result})
        })).catch(()=>{if (this.assistant === assistant) this.update({feedback:'failure'})})
        return
      }
      this.update({ busy:true })
      const reply: WxLine = { role:'assistant', text:'' }
      const typing = context ? this.typing(account, context, signal).catch(()=>undefined) : undefined
      try {
        const pick = this.host.resolve(preferred)
        if (!pick) throw Error()
        // Keep the visible transcript and attachment handles. Once the divider scrolls
        // out of the bounded log, every remaining line belongs to the current chat.
        const start = this.conversationStart ? this.state.lines.lastIndexOf(this.conversationStart) + 1 : 0
        const prompt = this.state.lines.slice(start).filter(m => !m.failed && m.text && m.role !== 'notice' && m.role !== 'outbound')
          .slice(-15).map(m => (m.role === 'assistant' ? 'Assistant: ' : 'User: ') + m.text).join('\n').slice(-24000)
        reply.text = await this.host.answer(pick, prompt, signal)
        if (!reply.text.trim()) throw Error()
      } catch { reply.failed = 'model' }
      finally { void typing?.then(cancel => cancel?.()) }
      if (signal.aborted) return
      if (context) {
        try {
          await this.serial(()=>this.pushText(account, reply.failed ? '当前模型暂时无法回复，请在 AgentOS 中检查 CLI 和模型。' : reply.text, signal, context))
        } catch { reply.failed ??= 'delivery' }
      }
      if (!signal.aborted) {
        this.append(reply)
        this.update({ busy:false })
      }
    })
    return this.queue
  }
}

function accepted(account: Account, msg: WeixinMessage) {
  return !!account.owner && msg.from_user_id === account.owner && !msg.group_id && msg.message_type === MessageType.USER &&
    !!msg.context_token && (!!msg.message_id || msg.seq != null) && !account.seen.includes(msg.message_id ?? String(msg.seq))
}

export function incoming(account: Account, msg: WeixinMessage) {
  if (!accepted(account, msg)) return ''
  return msg.item_list?.map(i => {
    const text = i.type === MessageItemType.TEXT ? i.text_item?.text : i.voice_item?.text
    if (!text) return ''
    const quote = i.ref_msg?.message_item?.text_item?.text ?? i.ref_msg?.title
    return quote ? '[引用] ' + quote.slice(0,1000) + '\n' + text : text
  }).filter(Boolean).join('\n').trim().slice(0, 8000) ?? ''
}
