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
