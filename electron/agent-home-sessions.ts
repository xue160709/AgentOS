import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync, utimesSync } from 'node:fs'
import path from 'node:path'
import { relativeWithin, writePrivateFile } from './agent-home-paths'

const columnKeys = new Set(['path','cwd','relativePath','skillPath','filePath','absolutePath','rootPath','sourcePath','workingDirectory'])

// 只变换结构化路径。消息正文、指令、草稿文本、ID 以及项目外部附件原样保留。
function mapFields(value: unknown, relocate: (input:string) => string): boolean {
  if (!value || typeof value !== 'object') return false
  let changed = false
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string' && columnKeys.has(key)) {
      const next = relocate(entry)
      if (entry !== next) { (value as Record<string, unknown>)[key] = next; changed = true }
    } else if (mapFields(entry,relocate)) changed = true
  }
  return changed
}

function jsonFile(file: string, relocate: (input:string) => string, lines = false) {
  const info = lstatSync(file)
  if (!info.isFile() || info.nlink!==1) throw Error('unsafe-session-file')
  const original = readFileSync(file,'utf8')
  let changed = false
  let partial = false
  const result = (lines ? original.split('\n') : [original]).map(line => {
    if (lines && (partial || !line.trim())) return line
    let value:unknown
    try { value = JSON.parse(line) } catch (error) {
      if (!lines) throw error
      // 与正文读取器保持一致。最后一次写入中断时保留有效前缀和原始尾部。
      partial = true
      return line
    }
    if (!lines && (!value || typeof value !== 'object' || Array.isArray(value))) throw Error('invalid-snapshot')
    if (!mapFields(value,relocate)) return line
    changed = true
    return JSON.stringify(value)
  })
  if (changed) {
    writePrivateFile(file,result.join('\n'))
    utimesSync(file,info.atime,info.mtime)
  }
}
function visit(dir: string, extension: string, apply:(file:string)=>void) {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir,{withFileTypes:true})) {
    const file = path.join(dir,entry.name)
    if (entry.isDirectory()) visit(file,extension,apply)
    else if (entry.isFile() && entry.name.endsWith(extension)) apply(file)
  }
}
const literal = (s:string) => "'" + s.replaceAll("'","''") + "'"
function sqlite(db: string, sql: string): Record<string,string>[] {
  const result = execFileSync(process.platform === 'darwin' ? '/usr/bin/sqlite3' : 'sqlite3',
    ['-init',process.platform==='win32'?'NUL':'/dev/null','-batch','-bail','-json',db],
    {input:sql+'\n',encoding:'utf8',timeout:60000, maxBuffer:64*1024*1024, stdio:['pipe','pipe','pipe']})
  return result.trim() ? JSON.parse(result) : []
}

// 数据库和两套正文在同一份离线副本中转换。SQLite 的 WAL 也要随库复制并在副本上合并。
export function rebaseSessions(dir: string, root: string, source: string, previousHome?: string) {
  const sessions = path.join(root,'sessions')
  const oldWork = path.join(source,'bot-workspaces')
  const relocate = (value:string) => {
    if (!path.isAbsolute(value)) return value
    const workspace = relativeWithin(oldWork,value)
    if (workspace) {
      const [id,...rest] = workspace.split(path.sep)
      if (/^[a-zA-Z0-9_-]+$/.test(id)) return path.join(root,'bots',id,'workspace',...rest)
    }
    const moved = previousHome && relativeWithin(previousHome,value)
    if (moved!==undefined) return path.join(root,moved)
    for (const name of ['skills','library']) {
      const entry = relativeWithin(path.join(source,name),value)
      if (entry!==undefined) return path.join(root,name,entry)
    }
    return value
  }
  for (const name of ['chat-workspace.json','runtime-development-workspace.json']) {
    const file = path.join(dir,name)
    if (existsSync(file)) jsonFile(file,relocate)
  }
  // 辅助状态本来就允许单条损坏。保留原始字节，避免一份坏草稿拦住所有会话。
  const auxiliary = (file:string) => {
    try { jsonFile(file,relocate) }
    catch (error) {
      if (!(error instanceof SyntaxError) && !(error instanceof Error && error.message==='invalid-snapshot')) throw error
      console.warn('[home] preserved unreadable auxiliary state')
    }
  }
  for (const name of ['project-chat-view-state.json','runtime-development-view-state.json']) {
    const file = path.join(dir,name)
    if (existsSync(file)) auxiliary(file)
  }
  visit(path.join(dir,'composer-drafts'),'.json',auxiliary)
  const db = path.join(dir,'chat-workspace.sqlite')
  const referenced = new Set<string>()
  if (existsSync(db)) {
    const tables = new Set(sqlite(db,"SELECT name FROM sqlite_master WHERE type='table';").map(row=>row.name))
    const changes = ['BEGIN IMMEDIATE;']
    for (const [table,folder] of [['threads','chat-sessions'],['runtime_development_threads','runtime-chat-sessions'],['projects','']]) {
      if (!tables.has(table)) continue
      const columns = sqlite(db,'PRAGMA table_info('+table+');').map(row=>row.name)
        .filter(name=>['rollout_path','cwd','skill_path','path'].includes(name))
      if (!columns.length) continue
      for (const row of sqlite(db,'SELECT id,'+columns.join(',')+' FROM '+table+';')) {
        const sets: string[] = []
        for (const column of columns) {
          const value = row[column]
          if (!value) continue
          let next = relocate(value)
          if (column === 'rollout_path') {
            const prefix = path.join(previousHome ? path.join(previousHome,'sessions') : source,folder)
            const relative = relativeWithin(prefix,value) ?? relativeWithin(path.join(sessions,folder),value)
            if (!relative) throw Error('unexpected-rollout-path')
            const local = path.join(dir,folder,relative)
            if (!lstatSync(local,{throwIfNoEntry:false})?.isFile()) throw Error('missing-rollout')
            referenced.add(local)
            next = path.join(sessions,folder,relative)
          }
          if (next !== value) sets.push(column+'='+literal(next))
        }
        if (sets.length) changes.push('UPDATE '+table+' SET '+sets.join(',')+' WHERE id='+literal(row.id)+';')
      }
    }
    if (changes.length > 1) {
      // 全文检索是衍生缓存，在第一次查询时用新路径重建。
      for (const name of ['search_documents','search_documents_fts']) if (tables.has(name)) changes.push('DELETE FROM '+name+';')
    }
    sqlite(db, changes.join('\n')+'\nCOMMIT;')
    if (sqlite(db,'PRAGMA quick_check;')[0]?.quick_check !== 'ok') throw Error('invalid-home-database')
  }
  for (const name of ['chat-sessions','runtime-chat-sessions']) {
    visit(path.join(dir,name),'.jsonl',file=>{
      // 老版本可能有未关联或不完整的正文存档。此类文件只原样保留，不重新激活。
      if (referenced.has(file)) jsonFile(file,relocate,true)
    })
  }
  return referenced.size
}
