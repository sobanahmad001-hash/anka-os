import test from 'node:test'
import assert from 'node:assert/strict'
import {approvedFigmaCopy,figmaCopyChecksum,orderApprovedFigmaCopy,sameFigmaCopyRequest} from '../../supabase/functions/_shared/figmaCopyLink.js'
const old='10000000-0000-4000-8000-000000000001',newer='10000000-0000-4000-8000-000000000002'
const approved=[{version_id:old,approval_id:'approval-old',approved_at:'2026-12-10',version:1},{version_id:newer,approval_id:'approval-new',approved_at:'2026-12-14',version:2}]
function db({rows=approved,selected=old,body='Original approved wording',error=false}={}){
 const calls=[]
 return {calls,rpc:async(name,args)=>{calls.push({name,args});return error?{error:{}}:name==='website_page_content_state'?{data:{approved:rows,selected_approval:rows.find(v=>v.version_id===(args.p_version||selected))||null}}:{data:{id:args.p_id,body}}}}
}
test('approved choice order defaults to latest without changing exact older identity',()=>{
 assert.equal(orderApprovedFigmaCopy(approved)[0].version_id,newer)
 assert.equal(approved[0].version_id,old)
})
test('canonical link reads exact same-page approval and hashes unnormalized body',async()=>{
 const client=db(),mapping={page_id:'page-a',content_version_id:old}
 const link=await approvedFigmaCopy(client,'org','project',mapping)
 assert.deepEqual(link,{version_id:old,approval_id:'approval-old',checksum:await figmaCopyChecksum('Original approved wording')})
 assert.deepEqual(client.calls[0].args,{p_org:'org',p_project:'project',p_page:'page-a',p_version:old})
 assert.equal(client.calls[1].args.p_id,old)
 assert.notEqual(await figmaCopyChecksum('A\r\nB'),await figmaCopyChecksum('A\nB'))
})
test('no approved copy remains explicit null; omission cannot bypass existing approval',async()=>{
 assert.equal(await approvedFigmaCopy(db({rows:[]}), 'o','p',{page_id:'page'}),null)
 await assert.rejects(()=>approvedFigmaCopy(db(),'o','p',{page_id:'page'}),/Select approved copy/)
})
test('unapproved, wrong-page, inaccessible and checksum changes fail closed',async()=>{
 for(const client of [db({rows:[]}),db({rows:approved.slice(1)}),db({error:true})])await assert.rejects(()=>approvedFigmaCopy(client,'org','project',{page_id:'wrong-page',content_version_id:old}))
 await assert.rejects(()=>approvedFigmaCopy(db(),'o','p',{content_version_id:old},true),/Preview/)
 await assert.rejects(()=>approvedFigmaCopy(db(),'o','p',{content_version_id:old,content_checksum:'a'.repeat(64)},true),/changed/)
})
test('original retry identity includes exact version and checksum, with legacy no-link compatibility',async()=>{
 const checksum=await figmaCopyChecksum('Original approved wording'),mapping={content_version_id:old,content_checksum:checksum},build={source:{content:{version_id:old,checksum}}}
 assert.equal(sameFigmaCopyRequest(mapping,build),true)
 for(const changed of [{...mapping,content_version_id:newer},{...mapping,content_checksum:'a'.repeat(64)},{content_version_id:old},{}])assert.equal(sameFigmaCopyRequest(changed,build),false)
 assert.equal(sameFigmaCopyRequest({}, {source:{}}),true)
 assert.equal(sameFigmaCopyRequest({content_version_id:null,content_checksum:null}, {source:{content:null}}),true)
 assert.equal(sameFigmaCopyRequest(mapping,{source:{}}),false)
})
test('a live team brief prevents linking previous approvals or skipping pending copy',async()=>{
 const client=db()
 const scoped={rpc:async(name,args)=>{
  const res=await client.rpc(name,args)
  if(name==='website_page_content_state')res.data.team_copy_version_id=newer
  return res
 }}
 for(const version of [old,null])await assert.rejects(approvedFigmaCopy(scoped,'org','project',{page_id:'page',content_version_id:version}),/current approved team copy/)
 assert.equal(client.calls.some(c=>c.name==='work_content_version'),false)
 assert.equal((await approvedFigmaCopy(scoped,'org','project',{page_id:'page',content_version_id:newer})).version_id,newer)
})
test('a reviewed design cannot be substituted at preview, save or response recovery',async()=>{
 const client=db()
 const scoped={rpc:async(name,args)=>{
  const res=await client.rpc(name,args)
  if(name==='website_page_content_state')res.data.team_design={status:'approved',version_id:'design-id',file_key:'fixture',desktop_id:'1:2',mobile_id:'1:3'}
  return res
 }}
 const mapping={page_id:'page',desktop:'1:2',mobile:'1:3',content_version_id:old,design_version_id:'design-id'}
 const link=await approvedFigmaCopy(scoped,'o','p',mapping,false,'fixture')
 assert.equal(link.design_version_id,'design-id')
 const confirmed={...mapping,content_checksum:link.checksum}
 assert.equal(sameFigmaCopyRequest(confirmed,{source:{content:link}}),true)
 assert.equal(sameFigmaCopyRequest({...confirmed,design_version_id:'other'},{source:{content:link}}),false)
 for(const change of [{desktop:'2:1'},{mobile:'3:1'},{design_version_id:'another'}])
   await assert.rejects(approvedFigmaCopy(scoped,'o','p',{...confirmed,...change},true,'fixture'),/approved desktop/)
 await assert.rejects(approvedFigmaCopy(scoped,'o','p',confirmed,true,'other'),/approved desktop/)
})
