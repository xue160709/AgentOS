const fs=require('node:fs'),{join,resolve,dirname,basename}=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict')
const base=fs.realpathSync(process.argv[2]),root=join(base,'runtime')
assert.equal(dirname(base),__dirname)
assert(basename(base).startsWith('acceptance-'))
const type=process.argv[3]||'external'
assert(['external','plugins','create','resume','migrate'].includes(type))
const tmp=join(base,'run-'+(type==='resume'?'external':type))
fs.mkdirSync(tmp,{recursive:true})
const output=fs.mkdtempSync(join(base,type+'-proof-'))
const env={HOME:tmp,USERPROFILE:tmp,PATH:process.env.PATH,LANG:'zh_CN.UTF-8',TMPDIR:tmp,TMP:tmp,TEMP:tmp,XDG_CACHE_HOME:tmp,XDG_DATA_HOME:tmp,XDG_CONFIG_HOME:tmp,PROJECT_APP_TEST_BACKGROUND:'1',PROJECT_APP_EVIDENCE:output}
if(type==='resume')env.PROJECT_APP_REOPEN=join(tmp,fs.readdirSync(tmp).find(f=>f.startsWith('project-app-window-')))
if(process.env.REOPEN&&type==='migrate'){
 assert(/^project-app-window-[a-zA-Z0-9]+$/.test(process.env.REOPEN))
 env.PROJECT_APP_REOPEN=join(tmp,process.env.REOPEN)
}
const entry=join(root,'scripts','page-acceptance-'+type+'.cjs')
fs.copyFileSync(join(__dirname,process.env.REOPEN?'continue.cjs':'test.cjs'),entry)
console.log('PROOF',output)
const proc=cp.spawnSync(require(join(root,'node_modules/electron')),[entry,type,'--user-data-dir='+join(tmp,'chromium')],{cwd:root,env,stdio:'inherit',timeout:540_000})
if(proc.error)throw proc.error
process.exitCode=proc.status??1
