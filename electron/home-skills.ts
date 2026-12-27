import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { privateDirectory, writePrivateFile } from './agent-home-paths'
import { draftSkill } from './bot-draft-skill'
import { memoryCommand, type Install } from './memory-service'

const digest = (text:string) => createHash('sha256').update(text).digest('hex')

// 只更新应用曾安装且用户没有修改的文件，不写入第三方 CLI 的技能目录。
export function installHomeSkills(root:string, resources:string, memory:Install) {
  const skills = privateDirectory(path.join(root,'skills'))
  const receipt = path.join(root,'.bundled-skills.json')
  const old:Record<string,string> = Object.create(null)
  if (lstatSync(receipt,{throwIfNoEntry:false})?.isFile()) {
    try { Object.assign(old,JSON.parse(readFileSync(receipt,'utf8'))) }
    catch { console.warn('[home] skill manifest invalid, preserving installed files') }
  }
  const next = {...old}
  const install = (relative:string, text:string) => {
    const parts = relative.split('/')
    let dir = skills
    for (const name of parts.slice(0,-1)) dir = privateDirectory(path.join(dir,name))
    const output = path.join(dir,parts.at(-1)!)
    const stat = lstatSync(output,{throwIfNoEntry:false})
    if (stat) {
      if (!stat.isFile() || stat.nlink!==1 || stat.size>2*1024*1024) return
      const existing = readFileSync(output,'utf8')
      if (existing!==text && digest(existing)!==old[relative]) return
      if (existing!==text) writePrivateFile(output,text)
    } else writePrivateFile(output,text)
    next[relative] = digest(text)
  }
  const tree = (source:string, target:string) => {
    if (!existsSync(source)) return
    for (const item of readdirSync(source,{withFileTypes:true})) {
      const file = path.join(source,item.name)
      const name = target+'/'+item.name
      if (item.isDirectory()) tree(file,name)
      if (item.isFile() && !item.name.startsWith('.')) {
        const text = readFileSync(file,'utf8')
        install(name,text.replaceAll('{{CLI}}',()=>memoryCommand(memory)))
      }
    }
  }
  install('bot-draft/SKILL.md','---\nname: bot-draft\ndescription: '+draftSkill.description+'\n---\n\n'+draftSkill.body+'\n')
  tree(memory.skill,'agentos-memory')
  tree(path.join(resources,'.agents','skills','a2ui-project-home-panel'),'a2ui-project-home-panel')
  if (JSON.stringify(next)!==JSON.stringify(old)) writePrivateFile(receipt,JSON.stringify(next,null,2))
}
