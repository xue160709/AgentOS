import { createHash } from 'node:crypto'
import { AppData } from '../../electron/project-app/data'
import type { PageHostContext } from '../../electron/project-app/engine'

type Citation = {id:string;recordId?:string;title:string;text:string;url:string;source:string;sourceHash?:string}
const read = (input: unknown, max: number, required = true) => {
  if (input == null && !required) return ''
  if (typeof input !== 'string' || input.length > max || /[\0\u202a-\u202e\u2066-\u2069]/.test(input) ||
    (required && !input.trim())) throw new Error('请选一段较短且带有资料标题的文字')
  return input.trim()
}

function citation(value:unknown):Citation {
  const item = value as Citation
  const sourceId = read(item?.id, 500)
  const title = read(item?.title, 350)
  const text = read(item?.text, 8192)
  const source = read(item?.source,600,false)
  const sourceHash = read(item?.sourceHash,64,false)
  if (sourceHash && !/^[a-f0-9]{64}$/.test(sourceHash)) throw new Error('请重新核对摘录来源')
  const url = read(item?.url,2048)
  if (!/^\/(?!\/)[^\r\n\\]+$/.test(url)) throw new Error('待引用只能指向阅读器内的资料')
  // Multiple excerpts from the same issue must not replace each other.
  const id = createHash('sha256').update(JSON.stringify([sourceId,url,text])).digest('hex')
  return {id,recordId:sourceId,title,text,url,source,...(sourceHash ? {sourceHash} : {})}
}

let queue = Promise.resolve()
// An explicit, local transfer between a reading project and the writing project.
// A reader cannot list or remove items contributed by other projects.
export function createCitations(directory:string, ctx:Pick<PageHostContext,'confirm'|'check'>) {
  const data = new AppData({directory,folders:[],confirm:ctx.confirm,check:ctx.check})
  async function list(): Promise<Citation[]> {
    const value = await data.call('storage.get',['citations'])
    if (value == null) return []
    if (!Array.isArray(value) || value.length > 96) throw new Error('待引用列表无法读取')
    return value as Citation[]
  }
  function update(fn:(entries:Citation[])=>Citation[]) {
    const work = queue.then(async ()=>{
      ctx.check()
      await data.call('storage.set',['citations',fn(await list())])
    })
    queue = work.catch(()=>{})
    return work
  }
  return async function transfer(method:string, args:unknown[]) {
    if (method === 'reading.cite' && args.length === 1) {
      const entry = citation(args[0])
      if (!await ctx.confirm('把这段资料加入写作待引用？',
        ['目标 · 写作待引用（本机已授权的写作页面可见）',
          '只传递标题、摘录和来源定位。书桌笔记不会随附，原文和稿件保持不变。',
          '标题 · ' + entry.title, '来源 · ' + [entry.source,entry.url].filter(Boolean).join(' · '),
          '摘录\n' + entry.text].join('\n\n'))) {
        throw new Error('已取消加入待引用')
      }
      await update(rows=>{
        const others = rows.filter(item=>item.id!==entry.id)
        if (others.length>=96) throw new Error('待引用列表已满，请先在写作页移除已用内容。')
        return [entry,...others]
      })
      return true
    }
    if (method==='writing.citations' && !args.length) return list()
    if (method==='writing.removeCitation' && args.length===1 && typeof args[0]==='string') {
      await update(entries=>entries.filter(item=>item.id!==args[0]))
      return true
    }
    throw new Error('不支持的引用请求')
  }
}
