import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {attachReturnedFrame,latestQueue,queueText,fileKey,nodeId,frameUrl} from './automaticBoardReturn.js'

const project={id:'project',owner_id:'owner',organization_id:'org'}
const request={id:'queue',project_id:'project',organization_id:'org',author_id:'owner',channel:'branding',role:'user',body:queueText,created_at:new Date().toISOString()}
const reply={request:'queue',file:fileKey,node:nodeId}
test('only a fresh owner queue for the same scope is eligible',()=>{
  assert.equal(latestQueue([request],project),request)
  for(const change of [{author_id:'other'},{organization_id:'other'},{project_id:'other'},{channel:'website'},{body:'different'},{created_at:'2020-01-01'}]){
    assert.equal(latestQueue([{...request,...change}],project),undefined)
  }
})
test('wrong receipt never calls attach; RPC failure can be retried',async()=>{
  let calls=0
  const client={rpc:async(name,args)=>{
    assert.equal(name,'attach_work_card_asset')
    assert.equal(args.p_url,frameUrl)
    calls++
    return calls===1?{error:Error('offline')}:{data:'asset'}
  }}
  for(const change of [{file:'other'},{node:'32:2'},{request:'other'}]){
    await assert.rejects(attachReturnedFrame(client,project,'card',{...reply,...change},request))
  }
  assert.equal(calls,0)
  await assert.rejects(attachReturnedFrame(client,project,'card',reply,request),/offline/)
  assert.equal(await attachReturnedFrame(client,project,'card',reply,request),'asset')
})
test('concurrent plugin deliveries select the original frame, reject other origins and never create a replacement',async()=>{
  const version='a471f60e-25ed-4c99-be5b-6ead037e092a'
  const pages=[],errors=[]
  const frame={id:nodeId,type:'FRAME',getPluginData:()=>version,parent:{}}
  const figma={ui:{close(){}},root:{getPluginData:()=>nodeId},getNodeByIdAsync:async()=>frame,showUI:html=>pages.push(html),closePlugin:message=>errors.push(message),setCurrentPageAsync:async()=>{},currentPage:{},viewport:{scrollAndZoomIntoView(){}}}
  vm.runInNewContext(readFileSync(new URL('./automaticBoardPlugin.js',import.meta.url),'utf8'),{figma})
  const run=(origin)=>figma.ui.onmessage({action:'resolve',request:'queue',proof:'00000000-0000-4000-8000-000000000001',version,file:fileKey},{origin})
  await run('https://other.example')
  assert.equal(pages.length,1)
  await Promise.all([run('https://anka-os.vercel.app'),run('https://anka-os.vercel.app')])
  assert.ok(pages.slice(1).length===1 && pages.slice(1).every(p=>p.includes('node=223%3A4&proof=')))
  figma.root.getPluginData=()=>''
  await figma.ui.onmessage({action:'resolve',request:'retry',proof:'00000000-0000-4000-8000-000000000001',version,file:fileKey},{origin:'https://anka-os.vercel.app'})
  assert.match(errors[0],/original Raahbaan file/)
})
