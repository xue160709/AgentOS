// This isolated renderer has only synthetic documents. No external action is performed.
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import Writer from '../../index'
import { RichCodeBlock } from '../ui/Diagram'
import { createPageSession } from '../../bridge'
import type { Article, Directory, Library, LibraryFile, OpenLibrary } from '../contract'
import type { Draft } from '../ui/draft'
import '../../../../../src/theme/tokens.css'
import '../../../../../src/styles/base.css'
import '../../../../../src/styles/buttons.css'
import '../../../kit.css'

const sample = [
  '# 试写稿', '', '简单正文。', '', '## 章节标题', '',
  '| 项目 | 完成 |', '| --- | --- |', '| 验证 | 是 |', '',
  '$$', 'x^2 + y = z', '$$', '',
  '![测试点](dot.png)', '', '~~~ts', 'const value = true', '~~~', '', '最后一段。', '',
].join('\n')
const drafts = new Map<string, Draft>()
const contents = new Map<string,unknown>()
const sources = new Map<string,Article>()
const logs: { method: string; args: any[] }[] = []
const publications = ['draft','publish','illustrate']
const dot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9YLk/OMAAAAASUVORK5CYII='
const folder = (id: string, name: string, readonly: boolean): Directory =>
  ({ id, name, readonly, count:0, modified:1, kind:'directory', children:[] })
const writable = folder('drafts','我的草稿',false)
const source = folder('source','只读目录',true)
const authorised = folder('authorised','获准写作',false)
const library: Library = { title:'试用资料', articles:[source,writable,authorised],podcasts:[],mounts:[
  {id:'source',name:'只读目录',readonly:true,path:'资料',kind:'article',available:true},
  {id:'authorised',name:'获准写作',path:'获准写作',kind:'article',available:true},
  {id:'drafts',name:'我的草稿',managed:true,path:'应用内',kind:'article',available:true},
],warnings:[] }
function make(dir:Directory, name:string, text?:string) {
  const id = sources.size.toString(16).padStart(64, '0')
  const file:LibraryFile = { id, name:name+'.md', kind:'article', parent:dir.id, modified:1 }
  dir.children.push(file)
  dir.count++
  const article:Article = {id,revision:id+'-1',canIllustrate:!dir.readonly,readonly:!!dir.readonly,text:text??'# '+name+'\n\n'}
  sources.set(id, article)
  return {file,article}
}
const original = make(source, '试写稿',sample)
const first = original.article.id
let holdDraft: ((id: string, draft: Draft | null) => Promise<void>) | undefined
let fail = false
let deskScope = 'local'
let pin = [{id:'unique-excerpt-hash',recordId:'news-1', title:'引用材料',url:'/read/news-1?view=original#section', text:'一则待引用的内容',source:'示例'}]
const paper = {
  doi: '10.1234/ab.cd', en: 'HCI Test', authors: ['A. Author'], venue: 'CHI', year: 2026,
}
let paperCount = 1
const book = { space: 'read', id: 'note-1', kind: 'note', title: '阅读笔记', hash: 'book-version', day: '2026-01-02' }
let bookCurrent = true
const wrap = <T,>(value:T):T => structuredClone(value)
async function call(method:string,...args:any[]) {
  const [a,b] = args
  logs.push({method,args:wrap(args)})
  switch (method) {
    case 'open': return wrap<OpenLibrary>({library,document:sources.get(a??first)})
    case 'read': return wrap(sources.get(a))
    case 'image': return dot
    case 'get': return wrap(contents.get(a))
    case 'set':
      JSON.stringify(b, (_key, value) => {
        if (value === undefined) throw Error('未提供的字段不能写入本机存储')
        return value
      })
      contents.set(a,wrap(b)); return
    case 'setDirty': return
    case 'drafts': return wrap(Object.fromEntries(drafts))
    case 'saveDraft': if (holdDraft) return holdDraft(a,b)
      if (b) drafts.set(a,wrap(b)); else drafts.delete(a); return
    case 'capabilities': return {accounts:[],categories:[],illustration:false,setup:'仅测试，不发送'}
    case 'progress': return null
    case 'citations': return wrap(pin)
    case 'removeCitation': pin = pin.filter(row=>row.id!==a); return
    case 'readerStatus': return {ok:true,libraryRevision:'A'}
    case 'deskScope': return deskScope
    case 'navigate': return
    case 'readerQuery': if (a.method === 'data.detail')
      return {ok:true,wire:{id:'news-1',title:'引用材料',md:'# 引用材料\n\n一则待引用的内容',linkHash:'one'}}
      if (a.method === 'columnHci.browse') return { ok: true, wire: { data: { total: paperCount, d: paper } } }
      return { ok: true, wire: a.args[0].map((t: { space: string; id: string }) => t.id === book.id
        ? bookCurrent ? { status: 'ok', pin: book, passages: [
          { label: '书中原文', text: '来自作者的记录', by: '作者', chapter: '第三章' },
          { label: '我的想法', text: '这是我的看法' },
        ] } : { status: 'changed' }
        : ({ status: 'ok',
        pin: t.space === 'paper' ?
          {space:'paper',id:paper.doi,kind:'paper',title:paper.en,day:'2026',hash:'verified-paper'} :
          {space:'read',id:'news-1',kind:'report',title:'引用材料',day:'2026-12-24',hash:'one'},
      })) }
    case 'saveCopy': return wrap({...make(a.directory === authorised.id ? authorised : writable,a.name || '副本',a.text), library})
    case 'create': return wrap(make(a.directory === authorised.id ? authorised : writable,a.name,a.text))
    case 'save': {
      const old = sources.get(a.id)!
      if (fail || old.readonly || a.revision !== old.revision) throw Error('模拟保存冲突')
      const article = { ...old, text:a.text, revision:old.revision+'+' }
      sources.set(article.id,article)
      return wrap(article)
    }
    case 'copy': return
    case 'pdf': return true
    default: throw Error('unexpected call: '+method)
  }
}

const root = createRoot(document.querySelector('#root')!)
let session = createPageSession(call)
const paint = (key: string, id = first, active = true) => flushSync(() => root.render(
  <Writer key={key} active={active} initialUrl={'/writing?file=' + id} call={session} />
))
const q = <T extends Element=HTMLElement,>(selector:string) => document.querySelector<T>(selector)
const body = () => q<HTMLElement>('[data-testid=writing-article]')!
const button = (name:string) => q<HTMLButtonElement>('button[aria-label="'+name+'"]')
const delay = (n=30) => new Promise<void>(resolve=>setTimeout(resolve,n))
const expect = (ok:unknown, reason:string) => { if (!ok) throw Error(reason) }
const count = (method:string) => logs.filter(l=>l.method===method).length
const latest = (method:string) => logs.filter(l=>l.method===method).at(-1)?.args
const wait = async (condition:()=>unknown, reason:string) => {
  for (let i=0;i<170;i++) { if (condition()) return; await delay(25) }
  throw Error(reason+' '+(q('[role=alert]')?.textContent || '')+' '+(q('.wr-dialog')?.textContent?.slice(0,120)||''))
}
async function click(name:string) {
  await wait(()=>button(name)&& !button(name)!.disabled,'button '+name)
  button(name)!.click()
  await delay()
}
async function field(name:string,value:string) {
  const el = q<HTMLInputElement | HTMLTextAreaElement>('[data-mm-label="'+name+'"]')!
  if (!el) throw Error('field '+name)
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value')!.set!.call(el,value)
  el.dispatchEvent(new Event('input',{bubbles:true}))
  await delay()
}
async function atEnd() {
  body().focus()
  const last = body().querySelector('p:last-of-type')!
  const range = document.createRange()
  range.selectNodeContents(last)
  range.collapse(false)
  getSelection()!.removeAllRanges()
  getSelection()!.addRange(range)
  await delay(60)
}
async function type(text:string) {
  expect(document.execCommand('insertText',false,text),'insertText')
  await delay(55)
}
async function key(key:string,mod=false,shift=false) {
  const meta = navigator.platform.includes('Mac')
  body().dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,metaKey:mod&&meta,ctrlKey:mod&&!meta,shiftKey:shift}))
  await delay(45)
}
function progress(step:string) {
  parent.postMessage({step},'*')
}
async function check() {
  flushSync(() => root.render(<RichCodeBlock language="mermaid" code={'graph LR\nA[开始] --> B[结束]'} />))
  await wait(() => q('.wr-diagram img,.wr-diagram-error'), 'diagram init')
  if (q('.wr-diagram-error')) throw Error('diagram init: '+q('.wr-diagram-error')?.title)
  paint('a')
  await wait(()=>body() && q('.wr-media img') && q('.katex') && q('.wr-prose table'), 'initial article')
  const expected = innerWidth < 680 ? 'dark' : 'light'
  expect(innerWidth === (expected === 'dark' ? 390 : 1160), 'wrong viewport ' + innerWidth)
  expect(getComputedStyle(document.documentElement).colorScheme.includes(expected),
    'wrong theme ' + getComputedStyle(document.documentElement).colorScheme)
  expect(!('desktop' in window), 'unexpected desktop')
  let blocked = false
  try { void localStorage.length } catch { blocked = true }
  if (parent !== window) expect(blocked,'unexpected storage')
  expect(!q('.wr-host-header,.wr-host-history,.wr-paging,.wr-library-bar [aria-label="刷新资料库"]'), 'browser chrome')
  expect(q('.wr-document-bar .wr-actions'), 'inline article tools')
  expect(q('.wr-name-label')?.getAttribute('title') === '只读目录/试写稿.md', 'location title')
  expect(q('.wr-document-bar')!.scrollWidth <= q('.wr-document-bar')!.clientWidth + 1, 'toolbar overflow')
  expect(q('.wr-page')!.clientHeight>200 && q('.wr-page')!.scrollWidth <= innerWidth+1, 'layout')
  await wait(()=>q<HTMLImageElement>('.wr-media img')?.naturalWidth,'image')
  if (parent !== window) {
    // Chromium blocks programmatic focus in a sandbox until a real user activation.
    const paragraph = body().querySelector('p')!
    paragraph.scrollIntoView({ block: 'center' })
    const bounds = paragraph.getBoundingClientRect()
    progress('activate ' + Math.round(bounds.left + 10) + ' ' + Math.round(bounds.top + bounds.height / 2))
    await wait(() => document.hasFocus() && navigator.userActivation.hasBeenActive, 'activate editor')
    body().querySelector('h1')?.scrollIntoView({ block: 'start' })
  }
  progress('showcase')
  await delay(440)
  if (innerWidth < 680) {
    await click('打开资料库')
    expect(q('.wr-library-wrap.is-drawer'),'narrow drawer')
    await wait(() => q('.wr-library-wrap')?.contains(document.activeElement), 'drawer focus')
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await wait(() => !q('.wr-library-wrap.is-drawer'), 'drawer escape')
    await click('打开资料库')
    expect(q('.wr-library-wrap.is-drawer'),'narrow drawer reopen')
    await click('收起资料库')
  }
  if (!q('.wr-outline')) await click('文章目录')
  await wait(()=>q('.wr-outline'), 'outline')
  await click('文章目录')
  progress('layout')
  ;(document.activeElement as HTMLElement | null)?.blur?.()
  const firstPara = body().querySelector('p')!
  firstPara.scrollIntoView({ block: 'center' })
  await delay()
  const paraRect = firstPara.getBoundingClientRect()
  firstPara.dispatchEvent(new PointerEvent('pointermove', {
    bubbles: true, clientX: paraRect.left + 10, clientY: paraRect.top + Math.min(10, paraRect.height / 2),
  }))
  await click('块菜单')
  await wait(() => q('.wr-popup [role="listbox"][aria-label="块操作"]'), 'gutter block menu')
  expect(q('.wr-page')?.contains(document.activeElement), 'gutter focus in page')
  const firstActive = q('[role="listbox"][aria-label="块操作"]')?.getAttribute('aria-activedescendant')
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
  await wait(() => q('[role="listbox"][aria-label="块操作"]')?.getAttribute('aria-activedescendant') !== firstActive, 'gutter menu keyboard')
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await wait(() => !q('.wr-popup'), 'gutter menu escape')
  await atEnd()
  await type('测试内容')
  await wait(()=>drafts.get(first)?.text.includes('测试内容'),'recovery save')
  expect(!count('save') && !button('重试保存') && sources.get(first)!.text===sample,'read-only write')
  const unrelated = document.createElement('input')
  unrelated.style.cssText = 'position:absolute;top:-100px'
  document.body.append(unrelated)
  unrelated.focus({ preventScroll: true })
  const externalKey = (key:string, mod=false) => unrelated.dispatchEvent(new KeyboardEvent('keydown',
    {key, bubbles:true, cancelable:true, ctrlKey:mod}))
  expect(externalKey('s',true),'host shortcut intercepted')
  await delay()
  expect(!q('.wr-dialog') && !count('save'), 'host shortcut triggered save')
  await click('更多文章操作')
  unrelated.focus({ preventScroll: true })
  expect(externalKey('ArrowDown') && externalKey('Escape') && externalKey('Enter'), 'host shortcut intercepted by menu')
  await delay()
  expect(q('.wr-popup'),'host shortcut closed menu')
  await click('更多文章操作')
  unrelated.remove()
  await atEnd()
  await key('z',true)
  expect(!body().textContent?.includes('测试内容'),'undo')
  await wait(() => !drafts.has(first), 'undo clears recovery')
  await key('z',true,true)
  expect(body().textContent?.includes('测试内容'),'redo')
  await wait(()=>drafts.has(first),'redo recovery')
  paint('b')
  await wait(()=>body()?.textContent?.includes('测试内容'),'recovery reopen')
  expect(q('.wr-host-notice'),'recovery notice')
  await click('对照原稿')
  await wait(() => q<HTMLTextAreaElement>('[aria-label="磁盘原稿"]')?.value === sample, 'compare original')
  expect(q<HTMLTextAreaElement>('[aria-label="本机草稿"]')?.value.includes('测试内容'), 'missing recovered text')
  await click('继续编辑草稿')
  await click('另存副本')
  const target = q<HTMLSelectElement>('select[aria-label="副本保存位置"]')!
  expect(!target.value && target.options.length===2 && ![...target.options].some(option => option.value===source.id),'copy locations')
  await field('副本名称','继续写')
  await click('保存副本')
  await wait(()=>q('.wr-name-label')?.textContent==='继续写.md' && !drafts.has(first), 'save copy')
  expect(sources.get(first)!.text===sample && !count('save') && !latest('saveCopy')![0].directory,'original changed')
  progress('copy')
  const queued = pin
  pin = []
  const beforeReading = body().textContent
  await click('写作素材与引用')
  await wait(()=>q('.wr-dialog')?.textContent?.includes('送到写作'), 'explain local-only materials')
  expect(!button('查看已关联书桌'), 'unlinked desk appeared shared')
  await click('浏览阅读资料')
  await wait(()=>latest('navigate')?.[0] === '/library/report', 'browse approved sources')
  deskScope = 'shared'
  await click('写作素材与引用')
  await click('查看已关联书桌')
  await wait(()=>latest('navigate')?.[0] === '/desk?view=links', 'open shared materials')
  deskScope = 'local'
  pin = queued
  await click('写作素材与引用')
  await wait(()=>q('.wr-dialog')?.textContent?.includes('已确认的摘录'), 'confirmed excerpt visible')
  expect(!q('.wr-dialog')?.textContent?.includes('去书桌'), 'empty guide must not replace pending excerpts')
  await click('查看原文 引用材料')
  await wait(()=>latest('navigate')?.[0] === '/read/news-1?view=original#section', 'citation destination')
  expect(body().textContent === beforeReading, 'viewing changed the draft before explicit insertion')
  await click('写作素材与引用')
  await click('在文末插入 引用材料')
  await wait(()=>body()?.textContent?.includes('待引用'), 'citation')
  const recorded = [...drafts.values()].find(row => row.text.includes('一则待引用的内容'))
  expect(recorded?.insertions?.[0]?.marker===pin[0].url, 'draft must retain source')
  flushSync(() => root.render(null))
  session.dispose()
  session = createPageSession(call)
  paint('restored-citation',recorded!.base.id)
  await wait(()=>body()?.textContent?.includes('待引用') && q('.wr-host-notice'), 'restored citation')
  await key('s',true)
  await wait(()=>button('已保存') && count('save')===1,'save shortcut')
  const written = latest('save')![0]
  expect(written.text.includes('/read/news-1?view=original#section') && !written.text.includes('unique-excerpt-hash'),'citation URL')
  await wait(()=>(contents.get('reader.shelf.v1') as any)?.uses?.length===1,'citation lineage')
  expect((contents.get('reader.shelf.v1') as any).uses[0].pin.url === pin[0].url, 'lost original source URL')
  pin = [{ ...pin[0], id:'different-quote', text:'当前资料库里没有这句话', url:'/read/news-1?view=other' }]
  await click('写作素材与引用')
  await wait(()=>q('.wr-dialog')?.textContent?.includes('当前资料库里没有这句话'), 'different excerpt')
  const visits = count('navigate')
  await click('查看原文 引用材料')
  await wait(()=>q('.wr-dialog [role=alert]')?.textContent?.includes('未找到匹配'), 'stale excerpt verification')
  expect(count('navigate') === visits, 'stale reference opened the wrong source')
  await click('在文末插入 引用材料')
  await wait(()=>button('以待核对摘录插入 引用材料'), 'unmatched source warning')
  expect(!body().textContent?.includes('当前资料库里没有这句话'), 'unmatched quote inserted without consent')
  await click('以待核对摘录插入 引用材料')
  await wait(()=>body().textContent?.includes('【待核对】当前资料库里没有这句话'), 'unconfirmed source label')
  await key('s',true)
  await wait(()=>button('已保存') && count('save')===2, 'save unconfirmed quote')
  expect((contents.get('reader.shelf.v1') as any).uses.length===1, 'unconfirmed citation registered as verified')
  pin = [...pin, { source: '示例', id: 'extra-quote', recordId: 'news-1', title: '补充材料', url: '/read/news-1', text: '补充摘录' }]
  window.dispatchEvent(new Event('focus'))
  await wait(() => button('写作素材与引用')?.textContent?.includes('2'), 'focus refreshes citation count')
  await click('写作素材与引用')
  await click('复制待引用文字 补充材料')
  await wait(() => button('复制待引用文字 补充材料')?.textContent === '已复制' && latest('copy')?.[0]?.text === '补充摘录', 'citation copy feedback')
  await click('移除 补充材料')
  await wait(() => !button('移除 补充材料'), 'remove queued citation')
  await click('关闭')
  progress('paper')
  const paperLink = '/hci?tab=papers&doi=' + encodeURIComponent(paper.doi)
  pin = [{ id: 'paper-citation-1', recordId: 'paper:' + paper.doi, url: paperLink, source: paper.doi,
    text: 'A. Author · HCI Test · CHI 2026', title: paper.en }]
  await click('写作素材与引用')
  await click('查看原文 HCI Test')
  await wait(()=>latest('navigate')?.[0] === paperLink, 'HCI source lookup')
  await click('写作素材与引用')
  paperCount = 2
  await click('在文末插入 HCI Test')
  await wait(() => q('.wr-dialog [role=alert]')?.textContent?.includes('DOI 不唯一'), 'ambiguous DOI')
  expect(!button('以待核对摘录插入 HCI Test') && !body().textContent?.includes('HCI Test'), 'unsafe DOI insert')
  paperCount = 1
  await click('在文末插入 HCI Test')
  await wait(() => body().querySelector('a[href="https://doi.org/10.1234/ab.cd"]'), 'verified DOI insert')
  await key('s',true)
  const paperSaved = () => (contents.get('reader.shelf.v1') as any).uses.some((u: any) => u.pin.space === 'paper')
  await wait(() => button('已保存') && paperSaved(), 'DOI recorded only after save')
  await key('z',true)
  await key('s',true)
  await wait(() => button('已保存') && !paperSaved(), 'DOI removed after undo and save')
  await key('z',true,true)
  await key('s',true)
  await wait(() => button('已保存') && paperSaved(), 'DOI restored after redo and save')
  await click('更多文章操作')
  await click('发布与反馈')
  await field('阅读或播放','85')
  await field('互动量','4')
  await click('登记已发布')
  await wait(()=>(contents.get('reader.shelf.v1') as any)?.posts?.[0]?.views===85,'publication')
  await click('查看发布反馈')
  await wait(()=>q('.wr-result-grid')?.textContent?.includes('4.71%'),'feedback summary')
  progress('feedback')
  await delay(400)
  const feedbackId = (contents.get('reader.shelf.v1') as any).posts[0].id
  await click('查看来源 HCI Test')
  expect(latest('navigate')?.[0] === paperLink, 'feedback returns to DOI')
  paint('restored-citation', recorded!.base.id, false)
  await wait(() => !q('.wr-dialog'), 'release modal over reader')
  paint('restored-citation', recorded!.base.id)
  await wait(() => q('.wr-result-grid'), 'restore feedback after reader')
  await click('到粉丝页看反馈')
  expect(latest('navigate')?.[0] === '/followers?post=' + feedbackId, 'followers must select exact publication')
  // A linked followers project owns its own page. The return opens the same
  // document and publication after the previous writer has been unmounted.
  paint('return-from-followers', recorded!.base.id + '&post=' + feedbackId)
  await wait(() => q('.wr-result-grid')?.textContent?.includes('4.71%'), 'return to the exact registered publication')
  await click('更新反馈')
  await field('阅读或播放', '0')
  await field('互动量', '')
  await click('保存发布记录')
  await wait(() => {
    const post = (contents.get('reader.shelf.v1') as any).posts[0]
    return post.views === 0 && !('interactions' in post) && post.sources.length === 2
  }, 'editing keeps publication sources, zero and missing metric')
  await click('登记已发布')
  await wait(() => q('.wr-dialog [role=alert]')?.textContent?.includes('已有同平台'), 'duplicate publication guard')
  expect((contents.get('reader.shelf.v1') as any).posts.length === 1, 'duplicate publication recorded')
  await click('移除本地发布记录')
  await click('确认移除记录')
  await wait(()=>(contents.get('reader.shelf.v1') as any)?.posts?.length===0,'remove local receipt')
  await click('关闭')
  await click('更多文章操作')
  await click('导入到公众号')
  await wait(()=>q('.wr-dialog')?.textContent?.includes('尚未配置公众号'),'unconfigured receipt')
  await click('关闭')
  expect(!publications.some(name=>count(name)), 'external action')
  await click('生成配图')
  await wait(() => q('.wr-dialog')?.textContent?.includes('暂未启用配图'), 'unconfigured illustration')
  expect(button('开始生成')?.disabled && !count('illustrate'), 'unavailable illustration must not run')
  await click('关闭')
  progress('references')
  await click('更多文章操作')
  await click('复制 Markdown 原文')
  await wait(()=>latest('copy')?.[0]?.text.includes('待引用'),'copy text')
  await click('复制排版内容')
  await wait(()=>latest('copy')?.[0]?.html?.includes('data:image/png'),'formatted copy')
  await click('更多文章操作')
  await click('导出 PDF')
  await wait(()=>latest('pdf')?.[1]?.html?.includes('<h1'),'print')
  expect(latest('pdf')![1].title==='试写稿','pdf title')
  progress('export')
  await atEnd()
  await type('取消一次')
  fail = true
  await key('s',true)
  await wait(()=>button('重试保存'), 'retry not offered')
  const declined = count('save')
  const revision = latest('save')![0].revision
  await delay(1700)
  expect(count('save')===declined, 'automatic re-prompt')
  fail = false
  await click('重试保存')
  await wait(()=>button('已保存') && count('save')===declined+1, 'manual retry')
  expect(latest('save')![0].revision===revision,'manual retry changed revision')
  await atEnd()
  await type('关闭提示后重试')
  fail = true
  await key('s', true)
  await wait(() => button('关闭提示'), 'retry error banner')
  const dismissed = count('save')
  await click('关闭提示')
  expect(!q('.wr-error'), 'error dismissed')
  fail = false
  await click('更多文章操作')
  await click('重试保存')
  await wait(() => button('已保存') && count('save') === dismissed + 1, 'menu retry save')
  await atEnd()
  await type('冲突')
  fail = true
  await key('s',true)
  await wait(()=>q('.wr-error')?.textContent?.includes('模拟保存冲突'),'conflict')
  expect(!!button('另存为本地副本'),'conflict actions')
  fail = false
  await click('另存为本地副本')
  const other = q<HTMLSelectElement>('select[aria-label="副本保存位置"]')!
  other.value = authorised.id
  other.dispatchEvent(new Event('change',{bubbles:true}))
  await delay()
  await click('保存副本')
  await wait(()=>button('已保存') && count('saveCopy')===2,'conflict copy')
  expect(latest('saveCopy')![0].directory===authorised.id, 'authorized copy location')
  if (innerWidth < 680) await click('打开资料库')
  await click('新建文章')
  await field('文件名','新写作')
  const focusTrace: string[] = []
  const trackFocus = (e: Event) => {
    const el = e.target as HTMLElement
    focusTrace.push(e.type + ':' + el.tagName + '-' + (el.getAttribute('data-mm-label') || '').slice(0,14))
  }
  document.addEventListener('focusin',trackFocus,true)
  document.addEventListener('focusout',trackFocus,true)
  const create = button('创建并编辑')!
  expect(!create.disabled, 'create button disabled')
  // Chromium requires a real activation for focus in a cross-origin sandbox.
  const rect = create.getBoundingClientRect()
  progress('activate ' + Math.round(rect.left + rect.width / 2) + ' ' + Math.round(rect.top + rect.height / 2))
  await wait(()=>body()?.textContent?.includes('新写作') && !q('.wr-dialog'), 'create')
  await delay(135)
  document.removeEventListener('focusin',trackFocus,true)
  document.removeEventListener('focusout',trackFocus,true)
  expect(document.activeElement===body(),'new editor focus '+JSON.stringify(focusTrace)
    +' active=' + document.activeElement?.tagName + ' focused=' + document.hasFocus()
    +' inert='+!!body().closest('[hidden],[inert]')+' modal='+!!document.querySelector(':modal'))
  expect(body().querySelector('h1')?.textContent==='新写作', 'new title')
  await type('首行正文')
  await key('Enter')
  await type('第二行，自动保存')
  expect(body().querySelector('h1')?.textContent==='新写作' &&
    [...body().querySelectorAll('p')].map(p=>p.textContent).join('|').includes('首行正文|第二行，自动保存'), 'new article typing')
  await wait(()=>latest('save')?.[0]?.text?.includes('自动保存') && !drafts.size,'autosave')
  expect(latest('save')![0].text.startsWith('# 新写作\n\n首行正文\n\n第二行，自动保存'), 'typed paragraphs saved incorrectly')
  await atEnd()
  await key('/', true)
  await click('创建副本')
  await wait(() => body()?.textContent?.split('第二行，自动保存').length === 3, 'duplicate current block')
  await key('/', true)
  await click('编辑此块的 Markdown')
  await field('编辑此块的 Markdown', '调整后的**段落**')
  await click('应用')
  await wait(() => body().querySelector('strong')?.textContent === '段落', 'edit block Markdown')
  await key('z', true)
  await key('z', true)
  await wait(() => !body().querySelector('strong') && body().textContent?.split('第二行，自动保存').length === 2,
    'undo source edit and duplicate')
  await atEnd()
  await type(' /')
  await click('表格')
  await wait(()=>body()?.querySelector('table'),'table insert')
  await key('z',true)
  expect(!body().querySelector('table'), 'undo table')
  await atEnd()
  await type(' /')
  await click('公式')
  await field('插入公式','x^2 + y^2 = 25')
  q('textarea[data-mm-label="插入公式"]')!.dispatchEvent(new KeyboardEvent('keydown',
    {key:'Enter',bubbles:true,cancelable:true,ctrlKey:true}))
  await wait(()=>q('.wr-prose .katex'),'math shortcut')
  await atEnd()
  await type(' /')
  await click('图片')
  const transfer = new DataTransfer()
  transfer.items.add(new File([Uint8Array.from(atob(dot.split(',')[1]), c => c.charCodeAt(0))],'dot.png',{type:'image/png'}))
  const input = q<HTMLInputElement>('[aria-label="选择图片"]')!
  input.files=transfer.files
  input.dispatchEvent(new Event('change',{bubbles:true}))
  await wait(()=>q<HTMLImageElement>('.wr-media img')?.naturalWidth,'attachment upload')
  await key('s',true)
  await wait(()=>latest('save')?.[0]?.images?.[0]?.data===dot,'image saved')
  await atEnd()
  await type(' /')
  await click('流程图')
  await field('插入流程图','graph LR\nA[开始] --> B[结束]')
  await click('应用')
  await wait(()=>q('.wr-prose .wr-diagram img'),'mermaid rendering')
  expect(q<HTMLImageElement>('.wr-diagram img')?.alt?.includes('开始') &&
    q<HTMLImageElement>('.wr-diagram img')?.alt?.includes('结束'),'missing diagram labels')
  await key('s',true)
  await wait(()=>button('已保存'),'diagram save')
  await click('更多文章操作')
  await click('导出 PDF')
  await wait(() => latest('pdf')?.[1]?.title==='新写作' && latest('pdf')?.[1]?.html?.includes('开始'), 'diagram exported')
  expect(!latest('pdf')![1].html.includes('<svg'), 'raw diagram reached export')
  progress('blocks')
  await delay(460)
  const markdown = new DataTransfer()
  markdown.items.add(new File(['# 导入样例\n\n本次只用样例。'],'导入样例.md',{type:'text/markdown'}))
  q('.wr-page')!.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:markdown}))
  await click('导入')
  await wait(()=>body()?.textContent?.includes('本次只用样例。'),'import markdown')
  expect(!publications.some(name=>count(name)), 'unexpected publication')
  progress('import')
  await atEnd()
  await type('[回试写稿](/writing?file=' + first)
  await type(')')
  await wait(() => body().querySelector('a[href="/writing?file=' + first + '"]'), 'internal writing link')
  body().querySelector('a[href="/writing?file=' + first + '"]')!.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }),
  )
  await wait(() => q('.wr-dialog')?.textContent?.includes('要保存修改吗'), 'internal writing link guard')
  await click('放弃修改')
  await wait(() => q('.wr-name-label')?.textContent === '试写稿.md' && !q('.wr-dialog'), 'discard and follow writing link')
  if (innerWidth < 680) await click('打开资料库')
  expect(button('导入 Markdown'), 'import action')
  await click('管理文件夹')
  const before = count('open')
  await click('刷新资料库')
  await wait(() => count('open') > before && !q('.wr-dialog'), 'refresh folders')
  progress('slow-recovery')
  paint('slow-old')
  await wait(() => body()?.textContent?.includes('简单正文'), 'open for late save')
  await atEnd()
  let rejectOld: (error: Error) => void
  const firstResponse = new Promise<void>((_, reject) => { rejectOld = reject })
  let calls = 0
  holdDraft = (id, draft) => {
    if (++calls === 1) return firstResponse
    if (draft) drafts.set(id, wrap(draft))
    return Promise.resolve()
  }
  await type('A')
  expect(calls === 1, 'first draft missing')
  await type('B')
  expect(calls === 2 && drafts.get(first)?.text.includes('AB'), 'latest draft held behind unfinished request')
  flushSync(() => root.render(null))
  session.dispose()
  session = createPageSession(call)
  holdDraft = undefined
  paint('slow-new')
  await wait(() => body()?.textContent?.includes('AB') && q('.wr-host-notice'), 'recover after immediate unmount')
  rejectOld!(Error('stale failure'))
  await delay()
  expect(!q('.wr-error'), 'stale error leaked')
  await atEnd()
  holdDraft = async () => { throw Error('模拟空间不足') }
  await type('C')
  await wait(() => q('.wr-error')?.textContent?.includes('模拟空间不足'), 'active draft failure warning')
  holdDraft = undefined
  await click('重试同步恢复草稿')
  await wait(() => drafts.get(first)?.text.includes('ABC') && !q('.wr-error'), 'draft sync retry without typing')
  await atEnd()
  await type('D')
  await wait(() => drafts.get(first)?.text.includes('ABCD') && !q('.wr-error'), 'draft warning recovered')
  progress('multiple-recovery')
  const old = make(writable, '另一篇恢复稿', '# 原文旧版\n\n起始段落').article
  drafts.set(old.id, { base: old, text: old.text + ' · 本机新增', images: [] })
  sources.set(old.id, { ...old, text: '# 原文已更新', revision: 'changed-after-edit' })
  paint('multiple')
  await wait(() => body()?.textContent?.includes('ABCD'), 'initial draft visible')
  if (innerWidth < 680) await click('打开资料库')
  await click('查看草稿 另一篇恢复稿')
  holdDraft = async () => { throw Error('模拟暂存失败') }
  await click('暂存草稿并切换')
  await wait(() => q('.wr-dialog [role=alert]')?.textContent?.includes('未能暂存'), 'failure prevents switch')
  expect(body().textContent?.includes('ABCD'), 'changed to another draft on failed sync')
  holdDraft = undefined
  const beforeRecovery = count('save')
  await click('暂存草稿并切换')
  await wait(() => body()?.textContent?.includes('本机新增') && q('.wr-error')?.textContent?.includes('原文件已有新版本'),
    'non-landing conflict detection')
  expect(drafts.has(first) && drafts.has(old.id) && button('另存副本'), 'multiple draft preservation')
  await click('对照原稿')
  await wait(() => q<HTMLTextAreaElement>('[aria-label="磁盘原稿"]')?.value === '# 原文已更新', 'compare latest version')
  progress('compare')
  await delay(300)
  await click('放弃本机草稿')
  sources.set(old.id, { ...old, text: '# 原文再次更新', revision: 'changed-again' })
  await click('确认放弃本机草稿')
  await wait(() => q('.wr-dialog [role=alert]')?.textContent?.includes('原稿刚刚发生变化'), 'late version rejection')
  expect(drafts.has(old.id), 'lost draft while source changed')
  await click('放弃本机草稿')
  await click('确认放弃本机草稿')
  await wait(() => body().textContent?.includes('原文再次更新') && !drafts.has(old.id), 'discard only the selected draft')
  expect(drafts.has(first) && count('save') === beforeRecovery, 'recovery unexpectedly overwrote another document')
  if (innerWidth < 680) await click('打开资料库')
  await click('查看草稿 试写稿')
  await wait(() => body()?.textContent?.includes('ABCD'), 'reopen kept draft')
  progress('materials')
  flushSync(() => root.render(null))
  session.dispose()
  contents.set('reader.shelf.v1', { materials: [book], uses: [], relations: [], posts: [] })
  session = createPageSession(call)
  paint('book', old.id)
  await click('写作素材与引用')
  await wait(() => button('设为本文参考 阅读笔记'), 'reader materials loaded')
  await click('设为本文参考 阅读笔记')
  await wait(() => button('取消参考 阅读笔记'), 'book reference established')
  expect(!body()?.textContent?.includes('来自作者的记录'), 'reference changed document')
  await click('取消参考 阅读笔记')
  bookCurrent = false
  await click('在文末插入书中原文')
  await wait(() => q('.wr-dialog')?.textContent?.includes('暂停插入'), 'changed book blocked')
  expect(!body()?.textContent?.includes('来自作者的记录'), 'old material inserted after replacement')
  bookCurrent = true
  await click('关闭')
  await click('写作素材与引用')
  await click('在文末插入书中原文')
  expect(body()?.textContent?.includes('「来自作者的记录」——作者《阅读笔记》，第三章') &&
    !body().textContent?.includes('这是我的看法'), 'book passage and thought mixed')
  await key('s',true)
  await wait(() => (contents.get('reader.shelf.v1') as any).uses.length === 1, 'saved book citation')
  await click('写作素材与引用')
  await click('在文末插入我的想法')
  await wait(() => body()?.textContent?.includes('读《阅读笔记》时的个人想法：这是我的看法'), 'labeled personal thought')
  await key('s',true)
  await wait(() => (contents.get('reader.shelf.v1') as any).uses.length === 2, 'saved personal thought')
  await click('写作素材与引用')
  await click('移出素材 阅读笔记')
  await wait(() => !button('移出素材 阅读笔记') && button('查看来源 阅读笔记'), 'saved references survive removal from materials')
  await click('查看来源 阅读笔记')
  expect(latest('navigate')?.[0] === '/read/note-1', 'incorrect book reference route')
  progress('late-image')
  await atEnd()
  const beforePaste = body().querySelectorAll('img').length
  let finishReader: () => void
  const originalRead = FileReader.prototype.readAsDataURL
  FileReader.prototype.readAsDataURL = function (blob: Blob) { finishReader = () => originalRead.call(this, blob) }
  try {
    body().dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
    await wait(() => !!finishReader, 'paste start')
    paint('book', old.id, false)
    await delay()
    paint('book', old.id)
    finishReader!()
    await delay(100)
    expect(body().querySelectorAll('img').length === beforePaste && !drafts.has(old.id), 'late image changed inactive manuscript')
  } finally { FileReader.prototype.readAsDataURL = originalRead }
  expect(!publications.some(name => count(name)), 'unexpected external action')
  root.unmount()
  session.dispose()
}
const failTest = (error:unknown) => parent.postMessage({failure:String(error).slice(0,360)},'*')
addEventListener('unhandledrejection',e=>failTest(e.reason))
addEventListener('error',e=>failTest(e.message))
void check().then(()=>parent.postMessage({done:true},'*'), failTest)
