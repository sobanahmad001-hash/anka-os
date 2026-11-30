import test from 'node:test'
import assert from 'node:assert/strict'
import {createWorkChatPreview,workChatPreviewEnabled,WORK_CHAT_PROJECT,WORK_CHAT_CARD} from './workChatPreview.js'
const scope={organization_id:'org',project_id:WORK_CHAT_PROJECT,card_kind:'engagement_work_item',card_id:WORK_CHAT_CARD}
function fixture(recovery){
 let allowed=true,canSave=true,environment='disposable',loss=false,revision=1,saves=0
 let draft={scope,status:'draft',post_id:7,title:'Synthetic Homepage',blocks:'Original',version:'v1'}
 const receipts=new Map(),commands=[]
 const adapter={authorize:async()=>({scope,can_read:allowed,can_save:canSave,target_environment:environment}),read:async()=>structuredClone(draft),save:async command=>{
  commands.push(structuredClone(command))
  if(receipts.has(command.request_id))return structuredClone(receipts.get(command.request_id))
  assert.equal(command.expected_version,draft.version);saves++;revision++
  draft={...draft,blocks:command.blocks,title:command.title,version:'v'+revision}
  const receipt={wordpress:{...draft,request_id:command.request_id,revision_id:revision},work:{...scope,request_id:command.request_id,version_id:'work-'+revision},published:false}
  receipts.set(command.request_id,structuredClone(receipt))
  if(loss){loss=false;throw Error('Response lost')}
  return receipt
 }}
 const flow=createWorkChatPreview({scope,adapter,recovery,requestId:()=> 'same-request'})
 return {flow,adapter,commands,get saves(){return saves},set allowed(v){allowed=v},set canSave(v){canSave=v},set environment(v){environment=v},set loss(v){loss=v},change(){draft={...draft,version:'later'}}}
}
async function prepare(f){await f.flow.read();return f.flow.prepare({title:'Synthetic Homepage',blocks:'Edited native blocks',summary:'Owner supplied edit'})}
test('preview is exact-card opt-in and never appears on production host',()=>{
 const input={hostname:'anka-os-git-feat-example.vercel.app',search:'?workChatPreview=1',projectId:WORK_CHAT_PROJECT,cardId:WORK_CHAT_CARD}
 assert.equal(workChatPreviewEnabled(input),true)
 for(const override of [{hostname:'anka-os.vercel.app'},{search:''},{projectId:'other'},{cardId:'other'}])assert.equal(workChatPreviewEnabled({...input,...override}),false)
})
test('read, prepare and review never save; explicit approval is exact',async()=>{
 const f=fixture(),p=await prepare(f)
 assert.equal(f.saves,0);await assert.rejects(f.flow.save(),/approval/)
 assert.throws(()=>f.flow.approve('different'),/exact proposal/)
 f.flow.approve(p.request_id);assert.throws(()=>f.flow.prepare({}),/Resolve/)
 const r=await f.flow.save();assert.equal(r.wordpress.post_id,7);assert.equal(f.saves,1)
 await f.flow.reopen();assert.deepEqual(await f.flow.save(),r);assert.equal(f.saves,1)
 assert.deepEqual(f.commands[0],f.commands[1])
})
test('response loss recovers same request and creates one disposable version',async()=>{
 const f=fixture(),p=await prepare(f);f.flow.approve(p.request_id);f.loss=true
 await assert.rejects(f.flow.save(),/Response lost/);assert.equal(f.saves,1)
 await f.flow.save();await f.flow.reopen();assert.equal(f.saves,1);assert.deepEqual(f.commands[0],f.commands[1])
})
test('revocation and read-only access block writes and receipt recovery',async()=>{
 const f=fixture(),p=await prepare(f);f.flow.approve(p.request_id);f.canSave=false
 await assert.rejects(f.flow.save(),/disposable/);assert.equal(f.saves,0)
 f.canSave=true;await f.flow.save();f.allowed=false
 await assert.rejects(f.flow.save(),/access/);await assert.rejects(f.flow.reopen(),/access/);assert.equal(f.saves,1)
})
test('production targets and cross-project reads fail closed',async()=>{
 const f=fixture(),p=await prepare(f);f.flow.approve(p.request_id);f.environment='production'
 await assert.rejects(f.flow.save(),/disposable/);assert.equal(f.saves,0)
 const g=fixture();g.adapter.read=async()=>({scope:{...scope,project_id:'other'},status:'draft',version:'v1',post_id:7})
 await assert.rejects(g.flow.read(),/match this card/)
})
test('reopen detects a later edit rather than claiming the old version is current',async()=>{
 const f=fixture(),p=await prepare(f);f.flow.approve(p.request_id);await f.flow.save();f.change()
 await assert.rejects(f.flow.reopen(),/changed after/)
})
test('duplicate clicks cannot execute concurrently',async()=>{
 const f=fixture(),p=await prepare(f);f.flow.approve(p.request_id)
 const one=f.flow.save();await assert.rejects(f.flow.save(),/already running/);await one;assert.equal(f.saves,1)
})

test('reload after response loss recovers the approved command without allocating another request',async()=>{
 let stored=null
 const recovery={read:()=>structuredClone(stored),write:value=>{stored=structuredClone(value)}}
 const f=fixture(recovery),p=await prepare(f);f.flow.approve(p.request_id);f.loss=true
 await assert.rejects(f.flow.save(),/Response lost/)
 const reopened=createWorkChatPreview({scope,adapter:f.adapter,recovery,requestId:()=>{throw Error('Must not allocate another request')}})
 assert.equal(reopened.snapshot().approved.request_id,p.request_id)
 await reopened.save();await reopened.reopen();assert.equal(f.saves,1)
 assert.throws(()=>createWorkChatPreview({scope:{...scope,project_id:'different'},adapter:f.adapter,recovery}),/does not match/)
 assert.throws(()=>{reopened.snapshot().receipt.wordpress.version='corrupt'},TypeError)
})
