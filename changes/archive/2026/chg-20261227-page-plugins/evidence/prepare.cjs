const fs=require('node:fs'),{join,resolve,dirname,basename}=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict'),{createHash}=require('node:crypto')
const {pathToFileURL}=require('node:url')
async function main(){
 const [repo,commit,pluginRoot,expected]=process.argv.slice(2)
 assert.match(commit,/^[a-f0-9]{40}$/)
 assert.equal(cp.execFileSync('git',['-C',repo,'rev-parse',commit+'^{commit}'],{encoding:'utf8'}).trim(),commit)
 const base=fs.mkdtempSync(join(__dirname,'acceptance-')),root=join(base,'runtime')
 console.log('STAGE',base)
 fs.mkdirSync(root)
 const env={HOME:base,USERPROFILE:base,PATH:process.env.PATH,LANG:'zh_CN.UTF-8',TMPDIR:base,TMP:base,TEMP:base,XDG_CACHE_HOME:base,XDG_DATA_HOME:base,XDG_CONFIG_HOME:base,PROJECT_APP_TEST_BACKGROUND:'1'}
 cp.execFileSync('git',['-C',repo,'archive','--output='+join(base,'source.tar'),commit,'electron','src','scripts','examples','package.json','index.html','voice.html','vite.config.ts','tsconfig.json','public'],{stdio:'inherit'})
 cp.execFileSync('tar',['-xf',join(base,'source.tar'),'-C',root])
 fs.symlinkSync(fs.realpathSync(join(repo,'node_modules')),join(root,'node_modules'),'junction')
 cp.execFileSync(join(root,'node_modules/.bin/vite'),['build'],{cwd:root,env,stdio:'inherit'})
 const fixture=join(base,'fixture')
 const {seedReader}=await import(pathToFileURL(join(root,'examples/project-apps/reference-fixtures/index.mjs')))
 seedReader(fixture)
 const dest=join(fixture,'.agentos/pages')
 const digests={}
 for(const id of ['intelligent-pages','writing']){
   const dir=join(pluginRoot,id)
   assert.equal(fs.realpathSync.native(dir),dir)
   fs.cpSync(dir,join(dest,id),{recursive:true,filter:(file)=>{
     const stat=fs.lstatSync(file)
     assert(!stat.isSymbolicLink())
     if(['node_modules','.git','.DS_Store'].includes(basename(file)))return false
     assert(!/^\.env/.test(basename(file)))
     if(stat.isFile())digests[file.slice(pluginRoot.length+1)]=createHash('sha256').update(fs.readFileSync(file)).digest('hex')
     return true
   }})
 }
 const hash=createHash('sha256').update(Object.keys(digests).sort().map(k=>digests[k]+'  '+k+'\n').join('')).digest('hex')
 console.log('PLUGIN TREE',hash)
 if(expected)assert.equal(hash,expected)
 fs.writeFileSync(join(base,'lock.json'),JSON.stringify({repo,commit,hash,digests},null,2))
 const drafts=join(fixture,'drafts')
 fs.mkdirSync(drafts)
 fs.writeFileSync(join(drafts,'01 海燕草稿.md'),'# 海燕草稿\n\n风掠过海面。\n',{flag:'wx'})
 for(const f of ['dist/index.html','dist-electron/main.js','dist-electron/preload.mjs','dist-electron/project-app/compiler.cjs'])assert(fs.existsSync(join(root,f)))
 console.log('READY',base)
}
main().catch(e=>{console.error(e);process.exitCode=1})
