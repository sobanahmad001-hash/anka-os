import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readDesignIndex} from '../../supabase/functions/_shared/sphereBrandSources.js'
const design=(name,children=[])=>({version:'v7',document:{children:[{name:'Website',children:[{type:'SECTION',name:'Final',children:[{id:'1:2',name,type:'FRAME',children}]}]}]}})
test('initial website scan avoids downloading vector data for every layer',async()=>{
 const calls=[]
 const {catalog,version}=await readDesignIndex({},async p=>{calls.push(p);return design('Homepage Desktop')})
 assert.equal(version,'v7')
 assert.equal(catalog.frames[0].id,'1:2')
 assert.deepEqual(calls,[{depth:'3'}])
 const next=await readDesignIndex({generation:1,indexDepth:catalog.index_depth},async p=>{calls.push(p);return design('Homepage Desktop')})
 assert.equal(next.catalog.index_depth,3)
 assert.deepEqual(calls[1],{depth:'3'})
})
test('never fingerprint partial brand layers, and reject version drift',async()=>{
 const read=async p=>design('Brand guidelines',p.geometry?[{type:'TEXT',characters:'Studio'}]:[])
 const {catalog}=await readDesignIndex({},read)
 assert.deepEqual(catalog.notes,['Studio'])
 assert.ok(catalog.brand_hashes['1:2'])
 await assert.rejects(readDesignIndex({},async p=>({...await read(p),version:p.geometry?'v8':'v7'})),/changed/)
})
test('preserve existing scans and approval history with full resolution',async()=>{
 for(const job of [{generation:2},{brand:{version:1}}]){
  const calls=[]
  await readDesignIndex(job,async p=>{calls.push(p);return design('Brand guidelines')})
  assert.deepEqual(calls,[{geometry:'paths'}])
 }
})

import {readDesignResponse} from '../../supabase/functions/_shared/sphereBrandSources.js'
test('large designs preserve source order, brand hashes and exact approval baseline',async()=>{
 const roots=[{id:'1:1',name:'Brand guidelines',type:'FRAME',children:[{type:'TEXT',characters:'Studio — test'}]},
  {id:'1:2',name:'Homepage Desktop',type:'FRAME'}]
 const file=(children,version='7')=>({version,document:{children:[{id:'1:0',name:'Website',children}]}})
 const job={file:'file',revision:2,brand:{version:1,file_key:'file',source_revision:2,file_version:'6',frames:['1:1']}}
 const big=()=>readDesignResponse(new Response('{"oversized":true}'),4)
 const expected=await readDesignIndex(job,p=>file(roots,p.version))
 const read=async p=>{
  if(p.depth==='2')return file(roots.map(({id})=>({id})))
  if(!p.ids||p.ids.includes(','))return big()
  assert.ok(['6','7'].includes(p.version))
  return file([...roots].reverse(),p.version)
 }
 assert.deepEqual(await readDesignIndex(job,read),expected)
 await assert.rejects(readDesignIndex(job,p=>p.ids==='1:2'?file([]):read(p)),/Incomplete/)
 await assert.rejects(readDesignIndex(job,p=>p.ids==='1:2'?file(roots,'8'):read(p)),/changed/)
 await assert.rejects(readDesignIndex(job,p=>p.ids==='1:2'?big():read(p)),/exceeds/)
 assert.deepEqual(await readDesignResponse(new Response(JSON.stringify(roots))),roots)
 await assert.rejects(readDesignResponse(new Response('{"bad":')),SyntaxError)
 let count=0
 await assert.rejects(readDesignIndex(job,()=>{count++;throw Error('access denied')}),/access denied/)
 assert.equal(count,1)
})
