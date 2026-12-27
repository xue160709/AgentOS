import { participantKey, sameParticipant, type GroupParticipant } from './group-members'
import { backendDisplayName } from './model-pick'
import { speakerName } from './group-chat'

export type InviteIntent = {
  targets: GroupParticipant[]
  unresolved: { name: string; choices: GroupParticipant[] }[]
  branch?: boolean
  leave?: boolean
}

function unique(picks: GroupParticipant[]) {
  return [...new Map(picks.map((p) => [participantKey(p), p])).values()]
}
function aliases(p: GroupParticipant) {
  if (p.bot) return [p.bot.name.toLowerCase()]
  const names = [p.anthropicModel, speakerName(p), backendDisplayName(p.backendId), p.backendId ?? 'claude-code']
  if (p.backendId === 'antigravity') names.push('agy')
  if (p.backendId === 'deepseek-harness') names.push('deepseek', 'dsh')
  if (!p.backendId || p.backendId === 'claude-code') names.push('claude')
  if (/(?:^|-)gemini/i.test(p.anthropicModel)) names.push('gemini')
  return names.map((name) => name.toLowerCase())
}

// 区分取消参与和限制工作内容。判断否定词管辖的动作，不能只按“先不要”这样的前缀拦截。
// 例如“不要问他们”和“不要让他们动代码”，前者撤回邀请，后者仍需嘉宾参与。
function cancelsParticipation(clause: string) {
  if (/(?:^|那就|还是|就|先|那)\s*算了(?:吧|啊|啦|呀|哦)?\s*$/.test(clause)) return true
  const negated =
    /不要|(?<![分区特识类判级性个差筛甄告辨])别|请勿|禁止|勿|不用|不必|无需|不想|不需要|不准|不允许|不可(?:以)?|不再|(?:先|暂)不(?!用|必|要|想|需|允许)|撤回|取消|撤销|停止|暂缓|免去/g
  for (const match of clause.matchAll(negated)) {
    // 只看本分句的谓词和对象。“不要改代码”和下一句的“讨论”没有管辖关系。
    const action = clause
      .slice(match.index + match[0].length)
      .trim()
      .replace(
        /^(?:再|去|继续|实际|真的|另外|同时|一起|直接|主动|现在|马上|立即|帮我|为我|先|要|本次|这次|刚才的|任何|额外|另行|\s)+/,
        '',
      )
    if (/^(?:了|吧|啦|啊|嘛)?$/.test(action)) {
      // “请求为什么被取消”“等待停止”是在描述话题，只有独立的祈使句才是撤销指令。
      if (
        /^(?:取消|撤回|撤销|停止|暂缓)$/.test(match[0]) &&
        !/(?:^|\s|请|先|直接|都|要|想|就|立即|马上|现在|帮我|还是|暂时|决定)$/.test(clause.slice(0, match.index))
      )
        continue
      return true
    }
    const verb = action.replace(
      /^(?:让|请)?(?:他们|它们|她们|大家|两位(?:嘉宾|模型)?|各位(?:嘉宾)?|其他(?:人|成员|模型|嘉宾)|嘉宾|模型)\s*(?:再|来|继续|去)?/,
      '',
    )
    if (
      /^(?:了|吧|啦|啊|嘛)?$/.test(verb) ||
      /^(?:问|询问|提问|讨论|邀请|邀约|咨询|请教|请来|叫|找|拉|再问|商量|打扰|麻烦|联系|唤醒|通知|参与|加入|回答|回复|交流|沟通|开群|群聊|群发|征求|转发|发给|分享|共享|派发|征询|聊天室|请他们|同他们)/.test(
        verb,
      )
    )
      return true
    if (
      /^(?:使用|用|启动|开启|发起|调用|调起|请求|运行|组织)(?:另外|任何|更多|新的|这次|本次|其他|其它|第三方|别的|其他的|群内|这两个|两位|外部|\s)*(?:cli|agent|ai|群聊|模型|会话|讨论|成员|嘉宾|邀请|协作|他们|它们|neon|opus|codex|agy|claude|deepseek)/i.test(
        verb,
      )
    )
      return true
    if (
      /^(?:把|给|向|对|与|和|同|跟|在|发送|交给|让|请).{0,36}(?:发给|分享|传给|发送|发消息|转交|提问|咨询|讨论|沟通|交流|复核|回答|参与|邀请|询问|问他们|问它们)/.test(
        action,
      )
    )
      return true
  }
  return false
}

// 撤回指令可以在下一句或下一行。只允许当前用户的草稿触发调度。
export function declinedInvitation(text: string) {
  const draft = text.trim().toLowerCase()
  const hostOnly =
    /(?:不劳烦|到此为止|只(?:想|要|需|需要)?(?:问|听|让|请|由|和)(?:你(?!们)|主持)|(?:你|主持人?)(?:自己|一个人|单独)(?:回答|回|说|来|处理|做|继续|决定|分析|总结))/
  if (hostOnly.test(draft)) return true
  if (
    /(?:是什么意思|什么意思|这(?:句话|句|个命令|条命令|个短语|段话)(?:怎么翻译|怎么写|怎么拼|怎么实现|是怎么实现的|如何实现|是指什么)|这(?:句|个)指令|这(?:个|种)说法)[?？。.!！\s]*$/.test(
      draft,
    )
  )
    return true
  if (
    /\b(?:never mind|nevermind|(?:do not|don't|don’t|no need to|stop|avoid|not to|let's not) (?:actually |really |ever )?(?:ask|invite|consult|contact|notify|involve|discuss|respond|reply|answer|send|share|call(?! (?:any |external )?(?:tools?|functions?)\b))|(?:only|just) (?:you|the host|the moderator)\b|on second thought|answer (?:on your own|by yourself|alone)|cancel (?:that|this|the (?:invite|invitation|discussion)))/.test(
      draft,
    )
  )
    return true
  return draft.split(/[。！？，,;；!?\r\n]+/).some(cancelsParticipation)
}

// 动词后面是时态、定语或对既有发言的描述时，发言者是讨论对象，并没有收到新任务。
function describesEarlierTurn(rest: string) {
  return /^(?:过|了|得|着|的|已经|曾经|之前|之后|完(?:了|成|的|毕|以后|后|，|,|$)|后(?:的|再|，|,|要|需要|我|$)|时(?:候|的|发现|说|，|,|$)|出(?:来|的)|以来|记录|内容|结果|结论|历史|情况|过程|这件事(?:是|值)|很(?:好|充分|不错)|不错|太(?:久|多)|挺|真是|似乎|怎么样了)/.test(
    rest.trim(),
  )
}

export function redirectsDiscussion(text: string) {
  return (
    !declinedInvitation(text) &&
    /^(?:请|现在|先)?(?:改谈|改聊|改为讨论|换个话题|改成讨论|换个方向讨论|switch (?:the )?topic to |focus instead on )/i.test(
      text.trim(),
    )
  )
}

// 逐个匹配已知名字，支持中文、空格和标点。较短的同前缀名字不能冒领点名。
function addresses(input: string, botNames: string[]) {
  const names: string[] = []
  let rest = input
  while (rest.startsWith('@')) {
    const tail = rest.slice(1)
    const botName = botNames.find(
      (name) =>
        tail.startsWith(name) &&
        /^(?:$|[,，、:：?!！？。\s]|请|看看|分析|继续|复核|回答|补充|你怎么看)/.test(tail.slice(name.length)),
    )
    const name = botName ?? /^([\w.-]+)(?=$|[,，、:：?!！？。\s]|[\u4e00-\u9fff])/.exec(tail)?.[1]
    if (!name || (!botName && botNames.includes(name))) return
    names.push(name)
    rest = tail.slice(name.length).replace(/^[\s,，、]+/, '')
  }
  return names.length ? { names, rest } : undefined
}

// 只解析用户在输入框开头给出的邀请。模型输出、引用、代码与普通叙述不会触发派发。
// 名称仅用于发现，跨 IPC 使用已配置的完整身份，不能让文本提供命令或会话参数。
export function groupIntent(
  text: string,
  catalog: GroupParticipant[],
  roster: GroupParticipant[],
  host: GroupParticipant | undefined,
  preferences: Record<string, string> = {},
): InviteIntent | undefined {
  const line = text.trim().split('\n')[0].trim().toLowerCase()
  if (!line || /^(?:\/|>|["'“「\x60]|假如|如果|不要|别|不必|不用|无需|请勿|先别)/.test(line)) return
  const active = unique(roster.filter((p) => !sameParticipant(host, p)))
  const result: InviteIntent = { targets: [], unresolved: [] }
  if (
    active.length &&
    /^(?:结束群聊|退出群聊|接下来你自己做|你自己继续|leave group|end group)[。.!！\s]*$/i.test(text.trim())
  )
    return { ...result, leave: true }
  if (declinedInvitation(text)) return
  const botNames = [
    ...new Set(
      [...catalog, ...active, ...(host ? [host] : [])].flatMap((p) => (p.bot ? [p.bot.name.toLowerCase()] : [])),
    ),
  ].sort((a, b) => b.length - a.length)
  if (active.length) {
    const address =
      /^(?:请|让)?(?:你们|大家|各位|所有人)(?:都|一起|再|继续|也|来|接着|重新|可以|帮我|[,，、\s])*(?:聊聊|聊|讨论|交流|看看|看|想想|想|说说|说|评估|评|谈谈|谈|分析|复核|检查|回答|给|补充|提|比较|辩|考虑)/.exec(
        line,
      )
    if (address && !describesEarlierTurn(line.slice(address[0].length))) return { ...result, targets: active }
    const broadcast = /^@(all|所有人)(?=$|[，,.:：!?！？\s])/.exec(line)
    if (broadcast && !botNames.includes(broadcast[1]) && !describesEarlierTurn(line.slice(broadcast[0].length)))
      return { ...result, targets: active }
    if (
      /^(?:(?:everyone|all of you)[, ]+\s*(?:please\s+)?(?:review|answer|consider|continue|discuss|check|compare|summarize|weigh in|respond|verify|comment|share)\b|(?:discuss|continue) (?:again|together)\b)/.test(
        line,
      )
    )
      return { ...result, targets: active }
  }
  const input = line.replace(/^(?:请|麻烦|帮我|请你|你)(?:你|再|帮我|去|\s)*/, '').trim()
  // 显式指定 agy 时只在该 CLI 内解析，不用其他供应商的同名模型填补缺席者。
  const scoped =
    /^(?:跟|和|与|找|邀请|叫上|请来|拉上|问问|问下|问一下|让|叫)\s*(?:agy|antigravity)(?:\s*cli)?(?:\s*的|\s+)\s*/.exec(
      input,
    )
  const request = scoped ? '和 ' + input.slice(scoped[0].length) : input
  const cn =
    /^(?:跟|和|与|找|邀请|叫上|请来|拉上|问问|问下|问一下|让|叫)\s*(.{1,128}?)(?:(?:一起|来|再|也|先|帮忙|帮我|分别|都|共同|相互|互相|\s)*(?:交流|讨论|商量|沟通|聊|评估|看一下|看看|分析|复核|检查|回答|评审|审查|给出|给点|说说|提提|判断|验证|辩论|对比|研究|反驳|发表))/.exec(
      request,
    )
  const en =
    /^(?:discuss (?:this )?with|ask|invite|talk to|consult)\s+([@\w.-]+(?:\s*(?:,|and|&)\s*[@\w.-]+)*)/i.exec(
      input,
    )
  const addr = addresses(input, botNames)
  const directed =
    /^([\p{L}\p{N}_.-]+?)[，,：:\s]*(?:你怎么看|怎么看|你来|请|展开|反驳|继续|回答|再说|补充|你觉得|你认为|你呢|说说|看看|解释|评估|复核|分析|来谈谈|来聊聊)/u.exec(
      input,
    )
  const branch =
    active.length &&
    /^(?:让|请|交给|把)?\s*@?([\w.-]+)(?:[，,\s]*)(?:的方案.{0,12}?让它)?(?:来|去|转为|转成|开|新建|独立|单独)*(?:负责|接手|子对话|子线程|子\s*thread|单独推进|独立推进)/i.exec(
      input,
    )
  if (cn && describesEarlierTurn(request.slice(cn[0].length))) return
  if (directed && describesEarlierTurn(input.slice(directed[0].length))) return
  if (addr && describesEarlierTurn(addr.rest)) return
  if (branch && describesEarlierTurn(input.slice(branch[0].length))) return
  let names: string[]
  if (branch) {
    names = [branch[1]]
    result.branch = true
  } else if (cn || en)
    names = (cn ?? en)![1]
      .split(/(?:和|与|跟|、|，|,|及|&|\band\b|\s)+/)
      .filter(Boolean)
      .map((s) => s.replace(/^@/, ''))
  else if (addr) names = addr.names
  else if (directed && active.length) names = [directed[1]]
  else return
  names = names.map((s) => (botNames.includes(s) ? s : s.replace(/\.+$/, '')))
  if (!names.length || names.some((s) => !s || (!botNames.includes(s) && !/^[\w.-]+$/.test(s)))) return
  const pool = unique([...catalog, ...active]).filter(
    (p) => !sameParticipant(p, host) && (!scoped || p.backendId === 'antigravity'),
  )
  const requested = [...new Set(names)]
  for (const name of requested) {
    const matches = pool.filter((p) => aliases(p).includes(name))
    const member = active.filter((p) => aliases(p).includes(name) && (!scoped || p.backendId === 'antigravity'))
    if (!matches.length && host && aliases(host).includes(name) && (!scoped || host.backendId === 'antigravity'))
      continue
    const choices = member.length ? member : matches
    const exact = choices.find((p) => participantKey(p) === preferences[name])
    const chosen = choices.length === 1 ? choices[0] : exact
    if (chosen?.bot && result.branch) return
    if (chosen) result.targets.push(chosen)
    else result.unresolved.push({ name, choices })
  }
  if (!result.targets.length && !result.unresolved.length) return
  if (
    !result.targets.length &&
    !result.unresolved.some((x) => x.choices.length) &&
    !scoped &&
    !requested.some((s) => /^(neon|opus|gemini|deepseek|codex|claude|agy|sonnet|haiku|luna|dsh)$/.test(s))
  )
    return
  result.targets = unique(result.targets)
  return result
}

/** A change of subject keeps the user's last audience. It is not an invitation. */
export function discussionRecipients(body: string, typed?: InviteIntent, manual?: GroupParticipant[], active?: GroupParticipant[]) {
  const redirect = !typed && active?.length && redirectsDiscussion(body)
  const request = redirect ? { targets: manual ?? active, unresolved: [] } : typed
  return { request, ...groupRecipients(body, request, manual) }
}

// Keep the edit and send paths consistent even when a user adds “请” before @.
export function startsWithAddress(text: string) {
  return /^\s*(?:(?:请|麻烦|帮我|你)(?:你|再|帮我|去|\s)*)?@/.test(text)
}

// 手动勾选后再点名，邀请名单保留，但本次只调明确指定的成员。
// 未解析的 @ 不得意外扩大为整组派发。空数组仍代表用户选择了“只问主持”。
export function groupRecipients(body: string, request?: InviteIntent, manual?: GroupParticipant[]) {
  const addressed = !!manual?.length && startsWithAddress(body)
  const named = !!manual?.length && !!request && !request.branch
  const explicit = addressed || named || !manual
  return {
    targets: explicit ? (request?.targets ?? []) : manual,
    unresolved: explicit ? (request?.unresolved ?? []) : [],
    missing: addressed && !request,
  }
}
