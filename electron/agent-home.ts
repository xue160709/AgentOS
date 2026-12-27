import { BotProfileStore } from './bot-profile-store'
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync,
  readdirSync, readlinkSync, readSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { privateDirectory, verifySeparateRoot, writePrivateFile } from './agent-home-paths'
import { rebaseSessions } from './agent-home-sessions'
export { resolveAgentHome } from './agent-home-paths'

const sessionEntries = [
  'chat-workspace.json','chat-workspace.sqlite','chat-workspace.sqlite-wal','chat-workspace.sqlite-journal',
  'chat-sessions','runtime-development-workspace.json','runtime-chat-sessions','thread-collaboration-v1.json',
  'project-chat-view-state.json','runtime-development-view-state.json','composer-drafts','token-receipts.jsonl',
]
const projectEntries = ['project-pages.json','project-apps']
const buckets = ['bots','groups','sessions','library','projects','skills']
const completed = '.home-v1.json'
const pending = '.home-import.json'
type Receipt = { version:1; root:string; backup:string; entries:string[]; rollouts:number }
export type AgentHome = ReturnType<typeof paths>

function paths(receipt:Receipt) {
  const root = receipt.root
  return { ...receipt, sessions:path.join(root,'sessions'), projects:path.join(root,'projects'),
    library:path.join(root,'library'), backups:path.join(root,'backups') }
}
function receiptAt(file:string): Receipt | undefined {
  const info = lstatSync(file,{throwIfNoEntry:false})
  if (!info) return
  if (!info.isFile() || info.size>65536) throw Error('invalid-home-receipt')
  const data = JSON.parse(readFileSync(file,'utf8')) as Receipt
  if (data.version !== 1 || !path.isAbsolute(data.root) || !/^import-[0-9a-f-]{36}$/.test(data.backup) ||
    !Array.isArray(data.entries) || !data.entries.every(name=>buckets.includes(name))) throw Error('invalid-home-receipt')
  return data
}
function hash(file:string) {
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  const digest = createHash('sha256'), buffer = Buffer.allocUnsafe(256*1024)
  try {
    let count = 0
    while ((count = readSync(fd,buffer,0,buffer.length,null))) digest.update(buffer.subarray(0,count))
    return digest.digest('hex')
  } finally { closeSync(fd) }
}

// 清单不包含浏览器、凭据或可重建的运行依赖。工作区内部链接仅保留链接本身。
function snapshot(from:string, to:string, parts:string[] = []) {
  const info = lstatSync(from)
  if (info.isSymbolicLink() && parts[0]==='bot-workspaces' && parts.length>2) {
    symlinkSync(readlinkSync(from),to)
  } else if (info.isDirectory()) {
    mkdirSync(to,{mode:0o700})
    for (const name of readdirSync(from)) {
      if (parts[0]==='project-apps' && (name==='dependencies' || name==='process') &&
        /^[a-f0-9]{64}$/.test(parts.at(-1) ?? '')) continue
      if (parts[0]==='library' && parts.length===1 && name==='index-v1') continue
      snapshot(path.join(from,name),path.join(to,name),[...parts,name])
    }
  } else if (info.isFile()) {
    copyFileSync(from,to,constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
    if (hash(from)!==hash(to)) throw Error('home-copy-mismatch')
    // 早期 JSON 快照没有 savedAt，存储器用文件时间判断是否比索引新。
    if (parts.length===1 && from.endsWith('.json')) utimesSync(to,info.atime,info.mtime)
  } else throw Error('unsafe-home-source')
}

function build(root:string, legacy:string, backup:string, stage:string, importLegacy:boolean): Receipt {
  const names = importLegacy && existsSync(legacy) ? readdirSync(legacy) : []
  const entries = new Set<string>()
  for (const name of [...sessionEntries,...projectEntries,'bots','bot-workspaces','library','skills','groups']) {
    if (!names.includes(name)) continue
    const bucket = sessionEntries.includes(name) ? 'sessions' : projectEntries.includes(name) ? 'projects'
      : name==='bot-workspaces' ? 'bots' : name
    const target = path.join(root,bucket)
    if (lstatSync(target,{throwIfNoEntry:false})) throw Error('home-target-conflict:'+bucket)
    entries.add(bucket)
    snapshot(path.join(legacy,name),path.join(backup,name),[name])
  }
  for (const bucket of buckets) {
    if (entries.has(bucket) || !lstatSync(path.join(root,bucket),{throwIfNoEntry:false})) entries.add(bucket)
    else privateDirectory(path.join(root,bucket))
  }
  for (const bucket of entries) {
    const dir = path.join(stage,bucket)
    if (existsSync(path.join(backup,bucket))) snapshot(path.join(backup,bucket),dir,[bucket])
    else privateDirectory(dir)
  }
  for (const name of [...sessionEntries,...projectEntries]) {
    if (existsSync(path.join(backup,name))) snapshot(path.join(backup,name),
      path.join(stage,sessionEntries.includes(name) ? 'sessions':'projects',name),[name])
  }
  const workspaces = path.join(backup,'bot-workspaces')
  if (existsSync(workspaces)) {
    for (const id of readdirSync(workspaces)) {
      if (id === '.DS_Store') continue
      if (!/^[\w-]+$/.test(id) || !lstatSync(path.join(workspaces,id)).isDirectory()) throw Error('invalid-bot-workspace')
      const dir = privateDirectory(path.join(stage,'bots',id))
      snapshot(path.join(workspaces,id),path.join(dir,'workspace'),['bot-workspaces',id])
    }
  }
  if (entries.has('bots')) new BotProfileStore(stage).upgradeLegacy()
  const rollouts = entries.has('sessions') ? rebaseSessions(path.join(stage,'sessions'),root,legacy) : 0
  return {version:1,root,backup:path.basename(backup),entries:[...entries],rollouts}
}

function finish(root:string, receipt:Receipt) {
  if (receipt.root!==root) throw Error('home-moved-during-import')
  const stage = path.join(root,'.'+receipt.backup)
  if (lstatSync(stage,{throwIfNoEntry:false}) && !lstatSync(stage).isDirectory()) throw Error('unsafe-home-stage')
  // 每个顶层目录只移动一次。进程中断后从同一批次恢复，不合并或覆盖用户数据。
  for (const entry of receipt.entries) {
    const from = path.join(stage,entry), to = path.join(root,entry)
    if (lstatSync(from,{throwIfNoEntry:false})) {
      if (!lstatSync(from).isDirectory() || lstatSync(to,{throwIfNoEntry:false})) throw Error('home-target-conflict:'+entry)
      renameSync(from,to)
    } else if (!lstatSync(to,{throwIfNoEntry:false})?.isDirectory()) throw Error('missing-home-stage')
  }
  renameSync(path.join(root,pending),path.join(root,completed))
  if (existsSync(stage) && !readdirSync(stage).length) rmSync(stage,{recursive:true})
}

export function prepareAgentHome(root:string, legacy:string, importLegacy=true) {
  const started = Date.now()
  try {
    verifySeparateRoot(root,legacy)
    const backups = privateDirectory(path.join(root,'backups'))
    let receipt = receiptAt(path.join(root,completed))
    if (!receipt) {
      receipt = receiptAt(path.join(root,pending))
      if (!receipt) {
        const token = 'import-'+randomUUID()
        const backup = privateDirectory(path.join(backups,token))
        const stage = privateDirectory(path.join(root,'.'+token))
        try {
          receipt = build(root,legacy,backup,stage,importLegacy)
          writePrivateFile(path.join(root,pending),JSON.stringify(receipt))
        } catch (error) {
          // 只清理本次尚未发布的副本，旧目录与用户预存的文件都不动。
          rmSync(stage,{recursive:true,force:true})
          rmSync(backup,{recursive:true,force:true})
          throw error
        }
      }
      finish(root,receipt)
      console.info('[home] imported',{rollouts:receipt.rollouts, ms:Date.now()-started})
    }
    for (const name of buckets) privateDirectory(path.join(root,name))
    if (receipt.root!==root) {
      // 用户整体移动个人目录后，仍然只使用移动后的正文，绝不从旧 userData 二次导入。
      rebaseSessions(path.join(root,'sessions'),root,legacy,receipt.root)
      receipt = {...receipt,root}
      writePrivateFile(path.join(root,completed),JSON.stringify(receipt))
    }
    for (const [name,content] of [['config.json','{"version":1}\n'],['AGENTS.md','']]) {
      const file = path.join(root,name)
      const info = lstatSync(file,{throwIfNoEntry:false})
      if (!info) writeFileSync(file,content,{flag:'wx',mode:0o600})
      else if (!info.isFile()) throw Error('invalid-home-file')
    }
    return paths(receipt)
  } catch (error) {
    console.error('[home] preparation failed',{code:(error as NodeJS.ErrnoException).code ?? 'invalid-data',ms:Date.now()-started})
    throw error
  }
}
