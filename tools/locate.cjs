// Read-only. Resolve current source locations on demand, including test coverage.
const fs=require('node:fs'), path=require('node:path'), ts=require('typescript')
process.chdir(path.resolve(__dirname,'..'))
const [query,...scope]=process.argv.slice(2)
const roots=scope.length?scope:['src','api','server']
const files=[]
function collect(p){
 if(!fs.existsSync(p)||fs.lstatSync(p).isSymbolicLink())return
 if(fs.statSync(p).isDirectory()){
  for(const child of fs.readdirSync(p).sort())if(!['dist','node_modules','.git'].includes(child))collect(path.join(p,child))
 }else if(/\.(?:[cm]?[jt]sx?|css)$/.test(p))files.push(p)
}
roots.forEach(collect)
const needle=(query||'').toLowerCase()
const defs=[],hits=[]
for(const file of files){
 const src=fs.readFileSync(file,'utf8')
 if(!needle){console.log(file,src.split('\n').length);continue}
 if(!src.toLowerCase().includes(needle))continue
 if(!file.endsWith('.css')){
  const tree=ts.createSourceFile(file,src,ts.ScriptTarget.Latest,true)
  const line=n=>tree.getLineAndCharacterOfPosition(n).line+1
  function visit(n){
   if((ts.isFunctionDeclaration(n)||ts.isVariableDeclaration(n)||ts.isMethodDeclaration(n)||ts.isTypeAliasDeclaration(n)||ts.isInterfaceDeclaration(n)||ts.isClassDeclaration(n))&&n.name?.getText(tree).toLowerCase().includes(needle)){
    defs.push(file+':'+line(n.getStart(tree))+'-'+line(n.end)+' '+n.name.getText(tree).slice(0,80))
   }
   ts.forEachChild(n,visit)
  }
  visit(tree)
 }
 src.split('\n').forEach((s,i)=>{
  const at=s.toLowerCase().indexOf(needle)
  if(at>=0)hits.push(file+':'+(i+1)+' '+s.slice(Math.max(0,at-28),at+Math.min(needle.length,50)+35).trim())
 })
}
if(needle){
 const all=defs.concat(hits)
 console.log(all.slice(0,24).join('\n'))
 if(all.length>24)console.log('共 '+all.length+' 筆，請加上檔案或目錄縮小搜尋範圍。')
 if(!all.length)process.exitCode=1
}
