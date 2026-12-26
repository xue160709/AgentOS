import type { MessageBoxOptions } from 'electron'
import type { AppUiLocale } from '../../src/desktop-types'
import type { AppTarget } from '../../src/project-app/extensions'

const PAGE = 3

/** Never use a conversation title as a system button or interpret its newlines as actions. */
export function threadLabel(title: string) {
  return title.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
}

/** Native host only. The untrusted page never receives the candidate list or navigation state. */
export async function chooseProjectThread(
  choices: readonly AppTarget[], locale: AppUiLocale,
  show: (options: MessageBoxOptions) => Promise<{ response:number }>,
): Promise<string | undefined> {
  const tr = (zh:string, en:string) => locale === 'en' ? en : zh
  const pages = Math.ceil(choices.length / PAGE)
  for (let page = 0; page >= 0 && page < pages;) {
    const entries = choices.slice(page * PAGE, (page + 1) * PAGE)
    const buttons = [tr('取消', 'Cancel'), ...entries.map((_, i) => tr('选 ', 'Choose ') + (i + 1))]
    const prev = page > 0 ? buttons.push(tr('上一页', 'Previous')) - 1 : -1
    const next = page + 1 < pages ? buttons.push(tr('下一页', 'Next')) - 1 : -1
    const { response } = await show({
      type:'question', buttons, defaultId:0, cancelId:0, noLink:true,
      message:tr('允许应用使用哪条项目对话？', 'Which project chat may the app use?'),
      detail:[
        tr('本次仅返回所选对话的名称和标识。发送消息、读取历史和使用工具会另行确认。',
          'Only the selected title and ID are shared. Sending, reading history and using tools need separate approval.'),
        ...entries.map((t, i) => (i + 1) + '. ' + threadLabel(t.name) + '  ·  ' + threadLabel(t.id).slice(-8)),
        (page + 1) + ' / ' + pages,
      ].join('\n\n'),
    })
    if (!Number.isInteger(response) || response <= 0 || response >= buttons.length) return
    if (response === prev) page--
    else if (response === next) page++
    else return entries[response - 1]?.id
  }
}
