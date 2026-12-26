import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, mkdirSync, existsSync, readFileSync, writeFileSync, linkSync, symlinkSync, renameSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const base = realpathSync(mkdtempSync(join(tmpdir(), 'agentos-writing-test-')))
after(() => rmSync(base, { recursive: true, force: true }))
const entry = fileURLToPath(new URL('./index.ts', import.meta.url))
await build({ entryPoints: [entry, join(dirname(entry), 'files.ts')], bundle: true, platform: 'node', format: 'esm', outdir: base, outExtension: { '.js': '.mjs' } })
const { createWritingService } = await import(pathToFileURL(join(base, 'index.mjs')))
const { fileID, key, readOnlyPath } = await import(pathToFileURL(join(base, 'files.mjs')))
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAgMBApMkOMAAAAAASUVORK5CYII=', 'base64')
const image = () => ({ name: 'image-' + randomUUID() + '.png', data: 'data:image/png;base64,' + png.toString('base64') })
const pasted = image => '![插图](attachments/' + image.name + ')'
const save = (doc, text, images = []) => ({ id: doc.id, revision: doc.revision, text, images })
const files = dir => readdirSync(dir).sort()
const lookup = (nodes,name) => {
  for (const node of nodes) {
    if (node.name === name) return node
    if (node.children) {
      const found = lookup(node.children, name)
      if (found) return found
    }
  }
}

function setup(t, extras = {}) {
  const root = mkdtempSync(join(base, 'case-'))
  const project = join(root, '测试目录')
  const directory = join(root, 'application-data')
  mkdirSync(project)
  const approvals = []
  const dirty = []
  const options = {
    folders: [{ id: 'project', name: '测试作品', path: project, primary: true }], directory,
    check() {}, confirm: async (...args) => { approvals.push(args); return true },
    onDirty: value => dirty.push(value), ...extras,
  }
  function start() {
    const service = createWritingService(options)
    t.after(() => service.dispose())
    return { service, call: (method,...args) => service.call(method,args) }
  }
  function write(file,bytes) {
    const dest = join(project,file)
    mkdirSync(dirname(dest),{ recursive: true })
    writeFileSync(dest,bytes)
    return dest
  }
  return { ...start(), start, project, directory, options, approvals, dirty, root, write }
}

test('read-only originals, source links and relative images survive as an independent local copy', async t => {
  const { service, call, write, start, approvals, project, directory } = setup(t)
  const text = '\ufeff# 技术札记\n![封面](./配图.png)\n[附录](详情%20A.md#概念)\n'
  const path = write('笔记.md',text)
  write('详情 A.md','附录文字')
  write('配图.png',png)
  write('.internal/忽略.md','隐藏')
  const id = fileID('article',path)
  const { document: original, library } = await call('open',id)
  assert.equal(library.articles[0].count,2)
  assert.equal(original.readonly,true)
  assert.equal(original.revision,key(text))
  assert.equal(original.text,text)
  assert.equal(existsSync(directory),false)
  assert.equal((await call('read',await call('link',id,'详情%20A.md#概念'))).text,'附录文字')
  assert.equal(await call('image',id,'./配图.png'),'data:image/png;base64,' + png.toString('base64'))
  await assert.rejects(call('save',save(original,'修改')),/只供阅读/)
  assert.deepEqual(await service.resolveArticle(original),{path,text:'',readonly:true})
  await assert.rejects(service.resolveImage(original,'./配图.png'),/可编辑/)
  const added = image()
  const copy = await call('saveCopy',{ ...save(original, text + '\n修改\n' + pasted(added), [added]), name:'独立副本' })
  assert.equal(copy.article.readonly,false)
  assert.ok(copy.library.articles.some(dir => dir.name === '我的草稿' && dir.count === 1))
  assert.match(copy.article.text,/!\[封面\]\(attachments\/image-/)
  assert.equal((await call('image',copy.file.id,'attachments/' + added.name)),added.data)
  const article = await service.resolveArticle(copy.article)
  assert.equal(article.path,join(directory,'writing','drafts','独立副本.md'))
  assert.deepEqual((await service.resolveImage(copy.article,'attachments/' + added.name)).bytes,png)
  assert.equal((await start().call('open',copy.file.id)).document.text,copy.article.text)
  assert.equal(readFileSync(path,'utf8'),text)
  assert.deepEqual(files(project),['.internal','笔记.md','详情 A.md','配图.png'].sort())
  assert.deepEqual(approvals,[])
})

test('lazy creation, denied writes, collision protection, per-document authorization and pasted images', async t => {
  let permit = false
  let confirms = 0
  const { call, service, project } = setup(t, { confirm: async () => { confirms++; return permit } })
  const { library } = await call('open')
  const directory = library.articles[0].id
  const create = name => call('create',{directory,name})
  await assert.rejects(create('../标题'),/路径/)
  await assert.rejects(create('未保存'),/许可/)
  assert.deepEqual(files(project),[])
  permit = true
  const { article } = await create('新文稿.md')
  const file = join(project,'drafts','新文稿.md')
  assert.equal(readFileSync(file,'utf8'),'# 新文稿\n\n')
  const attached = image()
  const saved = await call('save',save(article,'正文\n' + pasted(attached),[attached]))
  assert.equal(confirms,2)
  assert.equal((await service.resolveArticle(saved)).text,saved.text)
  await assert.rejects(service.resolveArticle(article),/已更改/)
  await assert.rejects(call('create',{directory,name:'新文稿'}), /同名/)
  assert.equal(await call('image',article.id,'attachments/' + attached.name),attached.data)
  const next = await create('切换文章')
  await call('read',next.file.id)
  await call('read',article.id)
  const before = confirms
  const more = await call('save',save(saved,saved.text + '\n内容变化'))
  assert.equal(confirms,before + 1)
  await call('save',save(more,more.text + '\n跟进'))
  assert.equal(confirms,before + 1)
})

test('disk conflict while confirming, explicit copy survives, duplicate attachments roll back', async t => {
  let file
  let mutate = true
  const { call, write, project } = setup(t, { confirm: async () => { if (mutate) writeFileSync(file,'其他编辑器改动'); return true } })
  file = write('drafts/阅读.md','初稿')
  const { document } = await call('open')
  const img = image()
  await assert.rejects(call('save',save(document,pasted(img),[img])),/已更改/)
  assert.equal(readFileSync(file,'utf8'),'其他编辑器改动')
  assert.deepEqual(files(join(project,'drafts')),['阅读.md'])
  const copy = await call('saveCopy',save(document,'抢救副本'))
  assert.equal(copy.article.text,'抢救副本')
  mutate = false
  const fresh = await call('read',document.id)
  await assert.rejects(call('save',save(fresh,pasted(img),[img,img])),/EEXIST/)
  assert.equal(readFileSync(file,'utf8'),'其他编辑器改动')
  assert.deepEqual(files(join(project,'drafts','attachments')),[])
})

test('only linked subfolders may be selected, mounting preferences survive, removal never deletes source', async t => {
  let selection
  const { call, root, project, write, start } = setup(t,{ pickFolder: async () => selection })
  const file = write('书稿/第三章.md','第三章')
  await call('open')
  assert.equal(await call('addFolder','article'),null)
  selection = root
  await assert.rejects(call('addFolder','article'),/项目设置/)
  selection = join(project,'书稿')
  const catalog = await call('addFolder','article')
  const mount = catalog.mounts.find(item => item.path === selection)
  const id = lookup(catalog.articles,'第三章.md').id
  assert.equal(mount.readonly,false)
  assert.equal((await start().call('open',id)).document.text,'第三章')
  await assert.rejects(call('addFolder','article'),/已包含/)
  await call('removeFolder',mount.id)
  assert.equal(readFileSync(file,'utf8'),'第三章')
  await assert.rejects(call('read',id),/不在资料库/)
  assert.ok(!lookup((await start().call('open')).library.articles,'第三章.md'))
})

test('recovery drafts persist independently, dirty notifications de-duplicate, stale calls do not execute', async t => {
  const { service, dirty, call, start, write } = setup(t)
  const file = write('草稿源.md','原稿')
  const { document: doc } = await call('open')
  const img = image()
  const draft = { base:doc,text:'恢复 ' + pasted(img),images:[img] }
  await call('setDirty',true)
  await call('setDirty',true)
  assert.equal(service.isDirty(),true)
  await call('saveDraft',doc.id,draft)
  service.dispose()
  assert.deepEqual(dirty,[true,false])
  await assert.rejects(call('read',doc.id),/已关闭/)
  const restarted = start()
  assert.deepEqual(await restarted.call('drafts'),{[doc.id]:draft})
  await restarted.call('saveDraft',doc.id,null)
  assert.deepEqual(await start().call('drafts'),{})
  assert.equal(readFileSync(file,'utf8'),'原稿')
  await assert.rejects(restarted.call('saveDraft','../invalid',null),/编号/)
  await assert.rejects(restarted.call('resolveArticle',doc),/不支持/)
})

test('podcast reads are bounded and anchored to the selected file revision', async t => {
  const { call, write } = setup(t)
  const bytes = Buffer.alloc(512 * 1024 + 5, 42)
  const file = write('podcasts/测试.mp3',bytes)
  const { document, library } = await call('open')
  assert.equal(library.podcasts[0].count,1)
  assert.equal(document.mime,'audio/mpeg')
  assert.equal(document.size,bytes.length)
  assert.ok(!document.audio.includes(file))
  const chunk = await call('audio',document.id,512 * 1024,10)
  assert.deepEqual(Buffer.from(chunk.base64,'base64'),bytes.subarray(512 * 1024))
  await assert.rejects(call('audio',document.id,-1,1),/区间/)
  await assert.rejects(call('audio',document.id,0,512 * 1024 + 1),/区间/)
  writeFileSync(file,'changed')
  await assert.rejects(call('audio',document.id,0,10),/变化/)
})

test('reject unsafe source names, encoded traversal, links, aliases and hidden paths', async t => {
  const { call, write, project, root, options } = setup(t)
  const file = write('drafts/正本.md','![图](img.png)')
  const sibling = join(root,'outside')
  mkdirSync(sibling)
  writeFileSync(join(sibling,'img.png'),png)
  symlinkSync(sibling,join(project,'drafts','escape'),'dir')
  symlinkSync(sibling,join(project,'drafts','attachments'),'dir')
  linkSync(join(sibling,'img.png'),join(project,'drafts','hard.png'))
  write('drafts/.private/note.md','ignored')
  const { document: doc, library } = await call('open')
  for (const bad of ['../img.png','%2e%2e%2fimg.png','/img.png','C:/img.png','https://bad/img.png','file:///img.png','escape/img.png','hard.png']) {
    await assert.rejects(call('image',doc.id,bad))
  }
  await assert.rejects(call('link',doc.id,'.private/note.md'),/超出/)
  const pastedImage = image()
  await assert.rejects(call('save',save(doc,pasted(pastedImage),[pastedImage])),/链接/)
  assert.deepEqual(files(sibling),['img.png'])
  assert.equal(readFileSync(file,'utf8'),'![图](img.png)')
  for (const value of ['NewAgentOS','nEwaGenTos-backup','NEWAGE~1','New-Agent_OS','ＮＥＷＡＧＥＮＴＯＳ']) {
    assert.ok(readOnlyPath(join(root,value,'drafts')))
    assert.throws(() => createWritingService({...options,directory:join(root,value)}),/只供阅读/)
  }
  await assert.rejects(call('create',{directory:library.articles[0].id,name:'文件-NewAgEntOS'}),/只供阅读/)
  const drafts = join(project,'drafts')
  renameSync(drafts,join(project,'original'))
  symlinkSync(join(project,'original'),drafts,'dir')
  await assert.rejects(call('read',doc.id),/链接/)
})

test('disposing during a native confirmation invalidates pending writes and cached roots', async t => {
  let resolveConfirm
  let presented
  const visible = new Promise(resolve => { presented = resolve })
  const { call, service, write } = setup(t,{confirm: () => new Promise(resolve => { resolveConfirm = resolve; presented() })})
  const path = write('drafts/原文.md','保留')
  const { document } = await call('open')
  const result = call('save',save(document,'覆盖'))
  await visible
  service.dispose()
  resolveConfirm(true)
  await assert.rejects(result,/已关闭/)
  assert.equal(readFileSync(path,'utf8'),'保留')
})

test('copy rewrites only actual image URLs, reports missing photos and never reuses the same default filename', async t => {
  const { call, write } = setup(t)
  const original = '正文中的 photo.png 不应改变。\n![附图](photo.png "标题")\n![找不到](缺图.png)\n'
  write('初始.md',original)
  write('photo.png',png)
  const { document } = await call('open')
  const first = await call('saveCopy',save(document,original))
  assert.match(first.article.text,/^正文中的 photo\.png 不应改变。/)
  assert.match(first.article.text,/!\[附图\]\(attachments\/image-.* "标题"\)/)
  assert.match(first.article.text,/!\[找不到\]\(缺图\.png\)/)
  assert.ok(first.library.warnings.some(warning => warning.includes('缺失')))
  assert.equal(first.file.name,'初始 副本.md')
  const second = await call('saveCopy',save(document,original))
  assert.equal(second.file.name,'初始 副本 2.md')
  assert.notEqual(second.file.id,first.file.id)
  assert.equal((await call('read',first.file.id)).text,first.article.text)
})

test('same-named articles across mounts keep separate identities; only single-project source supports illustration', async t => {
  const { options, start, call, root, write } = setup(t)
  const path = write('drafts/同名.md','主目录')
  const id = fileID('article',path)
  const { document } = await call('open',id)
  assert.equal(document.canIllustrate,true)
  const copy = await call('saveCopy',save(document,'私人副本'))
  assert.equal(copy.article.canIllustrate,false)
  const other = join(root,'第二目录')
  mkdirSync(join(other,'drafts'),{ recursive:true })
  const second = join(other,'drafts','同名.md')
  writeFileSync(second,'附加目录')
  options.folders.push({ id:'secondary',name:'第二目录',path:other,primary:false })
  const multi = start()
  const { document: primary, library } = await multi.call('open',id)
  assert.equal(primary.canIllustrate,false)
  assert.equal(primary.text,'主目录')
  assert.equal(library.articles[0].name,'测试作品')
  const additional = await multi.call('read',fileID('article',second))
  assert.notEqual(additional.id,primary.id)
  assert.equal(additional.text,'附加目录')
  assert.equal(additional.canIllustrate,false)
  assert.equal((await multi.call('drafts'))[id],undefined)
})

test('aliases of app data and forged mount selections cannot redirect writing outside the project', async t => {
  let chosen
  const { call, project, directory, root, write, start } = setup(t,{ pickFolder:async () => chosen })
  write('文稿.md','测试内容')
  const outside = join(root,'other-data')
  mkdirSync(outside)
  chosen = join(project,'alias')
  symlinkSync(outside,chosen,'dir')
  const { document } = await call('open')
  await assert.rejects(call('addFolder','article'),/链接/)
  symlinkSync(outside,directory,'dir')
  await assert.rejects(call('saveCopy',save(document,'本地副本')),/链接/)
  await assert.rejects(call('saveDraft',document.id,{base:document,text:'草稿',images:[]}),/链接/)
  assert.deepEqual(files(outside),[])
  await assert.rejects(start().call('create',{directory:'../../../',name:'越界'}),/资料库/)
})

test('removing a nested mount hides its source and attachment even if its parent remains mounted', async t => {
  let selected
  const { call, write, start, project } = setup(t, { pickFolder: async () => selected })
  const parent = write('目录.md','![图](私有/图示.png)')
  write('私有/章节.md','原稿')
  write('私有/图示.png',png)
  const id = fileID('article',parent)
  const { document } = await call('open',id)
  assert.equal(document.readonly,true)
  selected = join(project,'私有')
  const added = await call('addFolder','article')
  const subfolder = added.mounts.find(item => item.path === selected)
  const child = lookup(added.articles,'章节.md')
  assert.equal((await call('read',child.id)).readonly,false)
  const removed = await call('removeFolder',subfolder.id)
  assert.equal(lookup(removed.articles,'章节.md'),undefined)
  await assert.rejects(call('image',id,'私有/图示.png'),/移除/)
  await assert.rejects(start().call('read',child.id),/资料库/)
  assert.deepEqual(files(selected),['图示.png','章节.md'].sort())
})

test('saveCopy lets a read-only source enter the selected, approved single-project drafts folder with its images', async t => {
  const { call, project, write, service, approvals, start } = setup(t)
  const source = write('只读文章.md','正文\n![原图](截图.png)')
  write('截图.png',png)
  const dir = join(project,'drafts')
  const { library, document } = await call('open')
  const destination = library.articles.find(item => item.id === fileID('article',dir))
  assert.equal(destination.readonly,false)
  assert.equal(document.readonly,true)
  assert.equal(existsSync(dir),false)
  const added = image()
  const copy = await call('saveCopy',{ ...save(document,document.text + '\n' + pasted(added),[added]), directory:destination.id })
  assert.equal(approvals.length,1)
  assert.match(approvals[0][0],/副本/)
  assert.ok(approvals[0][1].includes(join(dir,'只读文章 副本.md')))
  assert.match(approvals[0][1],/2 张图片/)
  assert.equal(copy.file.parent,destination.id)
  assert.equal(copy.article.canIllustrate,true)
  assert.equal(copy.article.readonly,false)
  assert.equal((await service.resolveArticle(copy.article)).path,join(dir,copy.file.name))
  assert.equal(files(join(dir,'attachments')).length,2)
  assert.equal(await call('image',copy.file.id,'attachments/' + added.name),added.data)
  const next = await call('save',save(copy.article,copy.article.text + '\n再编辑'))
  assert.equal(approvals.length,1)
  assert.equal((await start().call('open',copy.file.id)).document.text,next.text)
  assert.equal(readFileSync(source,'utf8'),document.text)
  assert.deepEqual(readFileSync(join(project,'截图.png')),png)
  const duplicate = await call('saveCopy',{ ...save(document,document.text),directory:destination.id })
  assert.equal(duplicate.file.name,'只读文章 副本 2.md')
  assert.equal(approvals.length,2)
  const fallback = await call('saveCopy',save(document,document.text))
  assert.equal(fallback.file.name,'只读文章 副本.md')
  assert.equal(fallback.article.canIllustrate,false)
  assert.equal(approvals.length,2)
})

test('saveCopy rejects unselected, removed, read-only, protected and non-article destinations without a fallback', async t => {
  let selected
  const { call, project, root, write, directory, approvals } = setup(t,{ pickFolder: async () => selected })
  write('原稿.md','原始内容')
  write('podcasts/audio.mp3','fixture')
  const { document, library } = await call('open')
  const original = save(document,'保留内容')
  for (const requested of [null,'',project,join(root,'outside'),fileID('article',root),document.id,library.podcasts[0].id]) {
    await assert.rejects(call('saveCopy',{ ...original,directory:requested }),/资料库/)
  }
  await assert.rejects(call('saveCopy',{ ...original, directory:library.articles[0].id }),/只供阅读/)
  const target = fileID('article',join(project,'drafts'))
  await assert.rejects(call('saveCopy',{ ...original,directory:target,name:'New-Agent_OS' }),/只供阅读/)
  await assert.rejects(call('saveCopy',{ ...original,directory:target,name:'../路径穿越' }),/路径/)
  assert.equal(existsSync(directory),false)
  assert.equal(existsSync(join(project,'drafts')),false)
  selected = join(project,'独立资料')
  mkdirSync(selected)
  const added = await call('addFolder','article')
  const id = added.mounts.find(m => m.path === selected).id
  await call('removeFolder',id)
  await assert.rejects(call('saveCopy',{ ...original,directory:id }),/资料库/)
  assert.deepEqual(files(selected),[])
  assert.equal(existsSync(join(directory,'writing','drafts')),false)
  assert.equal(approvals.length,0)
})

test('saveCopy observes denial and a destination replacement while native approval is pending', async t => {
  let onConfirm = async () => false
  const { call, write, project } = setup(t,{ confirm: () => onConfirm() })
  write('原稿.md','正文\n![图](插图.png)')
  write('插图.png',png)
  const dir = join(project,'drafts')
  const { document } = await call('open')
  const input = { ...save(document,document.text),directory:fileID('article',dir) }
  await assert.rejects(call('saveCopy',input),/许可/)
  assert.equal(existsSync(dir),false)
  mkdirSync(dir)
  await call('open',document.id)
  onConfirm = async () => { renameSync(dir,join(project,'original')); mkdirSync(dir); return true }
  await assert.rejects(call('saveCopy',input),/位置/)
  assert.deepEqual(files(dir),[])
  assert.deepEqual(files(join(project,'original')),[])
  assert.deepEqual(readFileSync(join(project,'插图.png')),png)
})

test('an empty destination never recreates a missing project or adopts a replacement while approval is pending', async t => {
  let replace
  const { call, write, project, root } = setup(t,{ confirm: async () => { replace(); return true } })
  write('原始文章.md','保留')
  const { document } = await call('open')
  const copy = { ...save(document,'另存草稿'),directory:fileID('article',join(project,'drafts')) }
  const old = join(root,'before-picker')
  replace = () => { renameSync(project,old); mkdirSync(project) }
  await assert.rejects(call('saveCopy',copy),/位置/)
  assert.deepEqual(files(project),[])
  assert.deepEqual(files(old),['原始文章.md'])
  renameSync(project,join(root,'replaced'))
  await assert.rejects(call('saveCopy',copy))
  assert.equal(existsSync(project),false)
})

test('a linked newAgentOS only contributes read-only writing and daily report sources', async t => {
  const { write, options, start, project, approvals } = setup(t)
  const source = join(project, 'newAgentOS')
  const original = write('newAgentOS/ai-writing/drafts/original.md', '原稿')
  write('newAgentOS/daily-reports/2026-12-24/report.md', '报告')
  write('newAgentOS/private/hidden.md', '不属于写作资料')
  write('newAgentOS/README.md', '不属于写作资料')
  options.folders.push({ id:'linked', name:'资料', path:source, primary:false })
  const {call} = start()
  const {library} = await call('open')
  assert.equal(library.warnings.length, 0)
  assert.deepEqual(library.articles.filter(item => item.readonly).map(item => item.name).sort(), ['ai-writing','daily-reports'])
  for (const filename of ['hidden.md','README.md']) assert.equal(lookup(library.articles,filename), undefined)
  for (const filename of ['original.md','report.md']) {
    const doc = await call('read',lookup(library.articles,filename).id)
    assert.equal(doc.readonly,true)
    await assert.rejects(call('save',save(doc,'不允许覆盖')))
  }
  assert.equal(readFileSync(original,'utf8'),'原稿')
  assert.deepEqual(approvals,[])
})

test('a stale deep link never opens an unrelated article from the same library', async t => {
  const { call, write } = setup(t)
  write('无关原稿.md', '另一篇稿件')
  const stale = await call('open', 'a'.repeat(64))
  assert.equal(stale.document, undefined)
  assert.match(stale.error, /当前资料库/)
  assert.equal((await call('open')).document.text, '另一篇稿件')
})
