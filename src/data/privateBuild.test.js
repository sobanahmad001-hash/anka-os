import test from 'node:test'
import assert from 'node:assert/strict'
import {executeBuild,digest,collectFindings} from './privateBuild.js'

async function fixture(){
 const blocks='<!-- wp:anka/figma-layer {"kind":"heading"} -->Heading<!-- /wp:anka/figma-layer -->'
 const site={origin:'https://example.test',site_id:'site',post_id:15}
 const initial={...site,status:'draft',version:'a'.repeat(64),figma_renderer:'anka-figma-blocks-v1'}
 const wordpress={...initial,version:'b'.repeat(64),revision_id:27,blocks}
 const render_contract={version_id:'build',payload_checksum:'body',blocks_sha256:await digest(blocks)}
 const responses={prepare:{draft:initial,published:false,render_contract},save:{published:false,wordpress,render_contract,work:{version_id:'work'}},preview:{...site,version:wordpress.version,blocks_sha256:render_contract.blocks_sha256,html:'preview'}}
 const job={...site,request_id:'key'},events=[]
 const opts={version:'build',checksum:'body',checkpoint:async(action,data)=>{events.push([action,data]); Object.assign(job,data);return job},
 call:async(action,data)=>{events.push([action,data]);return responses[action]},
 check:async()=>[{width:390,errors:[],warnings:[],images:2}]}
 return {opts,responses,job,events}
}
test('only an exact private draft is reopened and measured',async()=>{
 const {opts,events}=await fixture()
 await executeBuild(opts)
 assert.deepEqual(events.map(x=>x[0]),['claim','prepare','reserve','save','saved','preview','checked'])
 assert.deepEqual(events[3][1],{request_id:'key',expected_version:'a'.repeat(64)})
 assert.ok(!JSON.stringify(events).includes('Heading'))
})
test('no writes on destination or status changes, no QA on unverified receipts',async()=>{
 for(const [side,field,bad] of [['prepare','origin','https://other.test'],['prepare','post_id',22],['prepare','status','publish'],['save','blocks','altered'],['save','revision_id',0],['preview','version','other'],['preview','site_id','new']]){
  const {opts,events,responses}=await fixture()
  const obj=responses[side]
  ;(obj.draft||obj.wordpress||obj)[field]=bad
  await assert.rejects(executeBuild(opts))
  assert.ok(!events.some(([name])=>name===(side==='prepare'?'save':'checked')))
 }
})
test('restart after interrupted QA skips writes and detects changed revision',async()=>{
 const {opts,responses,events}=await fixture()
 opts.check=async()=>{throw Error('offline')}
 await assert.rejects(executeBuild(opts),/offline/)
 responses.preview.version='changed'
 await assert.rejects(executeBuild(opts),/changed/)
 assert.equal(events.filter(x=>x[0]==='save').length,1)
})
test('lost receipt replays identical command, never rebases to a newer revision',async()=>{
 const {opts,events}=await fixture()
 const orig=opts.call
 opts.call=async(a,b)=>{const result=await orig(a,b);if(a==='save')throw Error('lost');return result}
 await assert.rejects(executeBuild(opts))
 opts.call=orig
 await executeBuild(opts)
 const saves=events.filter(x=>x[0]==='save')
 assert.equal(saves.length,2)
 assert.deepEqual(saves[0],saves[1])
 assert.equal(events.filter(x=>x[0]==='prepare').length,1)
})
test('review retains width and first diagnostics without markup',()=>{
 const report=collectFindings([{width:360,errors:['Clipped'],warnings:['Check font'],images:2}])
 assert.equal(report[0].issues,1)
 assert.equal(report[0].detail,'Clipped')
})
