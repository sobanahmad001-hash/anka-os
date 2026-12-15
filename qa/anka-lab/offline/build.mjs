import {build} from 'esbuild'
import {readFileSync,writeFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import {cases} from '../suite.mjs'
import {bootstrap,tests,scenario} from '../database.mjs'
import {fileURLToPath} from 'node:url'
const file=p=>new URL(p,import.meta.url)
const read=p=>readFileSync(file(p))
const output=await build({entryPoints:[fileURLToPath(file('./screen.mjs'))],bundle:true,format:'esm',platform:'browser',minify:true,write:false,external:['node:*']})
const bytes=p=>read('../node_modules/@electric-sql/pglite/dist/'+p)
const compress=raw=>gzipSync(raw,{level:8}).toString('base64')
const bundles={
  wasm:compress(bytes('pglite.wasm')),init:compress(bytes('initdb.wasm')),fs:compress(bytes('pglite.data')),
  crypto:bytes('pgcrypto.tar.gz').toString('base64'),fixture:compress(JSON.stringify({bootstrap,tests,scenario}))
}
const html=read('./screen.html').toString()
  .replaceAll('15 December 2026',new Date().toISOString().slice(0,10))
  .replace(/\b25\b/g,String(tests.length+Object.keys(cases).length))
  .replace('18 project checks',tests.length+' project checks')
  .replace('7 AI draft checks',Object.keys(cases).length+' AI draft checks')
  .replace('<!--PAYLOAD-->',()=>'<script id="parts" type="application/json">'+JSON.stringify(bundles)+'</script>')
  .replace('<!--APP-->',()=>'<script type="module">'+output.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script>')
  .replace('<!--NOTICE-->',()=>read('../node_modules/@electric-sql/pglite/LICENSE').toString().replaceAll('&','&amp;').replaceAll('<','&lt;'))
writeFileSync(process.argv[2]||'Anka_OS_Lab.html',html)
