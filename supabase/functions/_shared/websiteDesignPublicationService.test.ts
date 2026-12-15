import {assertEquals,assertRejects} from 'jsr:@std/assert@1.0.14'
import {designPublicationService} from './websiteDesignPublicationService.ts'
import {websiteNativeSnapshotChecksum as digest} from './websiteNativeDesign.js'
import {sha} from './websiteStaging.js'
const id=(n:number)=>'50000000-0000-4000-8000-'+String(n).padStart(12,'0')
async function fixture(){
 const scope={organization_id:id(1),project_id:id(2),page_id:id(3),work_item_id:id(4),page_revision:1,page_url:'https://fixture.example.test/advisory/'}
 const proposal={content:{title:'Saved fixture'}},checksum=await digest(proposal),blocks='<!-- wp:paragraph --><p>Saved fixture</p><!-- /wp:paragraph -->'
 const source={reply_id:id(5),design:{schema:'website_page_design_proposal',schema_version:1,status:'pending_review',scope,proposal,payload_checksum:checksum,sources:{moodboard:{source_mode:'native'}}},approvals:[{id:id(6),reply_id:id(5),payload_checksum:checksum,organization_id:id(1),project_id:id(2),page_id:id(3),review_mode:'native',renderer_version:'anka-native-desktop-mobile-v1',image_manifest:[]}]}
 const target={id:id(7),site_id:id(8),organization_id:id(1),project_id:id(2),base_url:'https://fixture.example.test'}
 const prepared={published:false,title:proposal.content.title,blocks,render_contract:{schema:'anka_website_design_blocks',schema_version:1,template:'anka-native-desktop-mobile-v1',reply_id:id(5),approval_id:id(6),payload_checksum:checksum,scope,draft_only:true,blocks_sha256:await sha(new TextEncoder().encode(blocks))},draft:{scope:{organization_id:id(1),project_id:id(2),card_kind:'engagement_work_item',card_id:id(4)},site_id:id(8),origin:target.base_url,post_id:30,status:'draft',version:'a'.repeat(64),blocks,title:proposal.content.title}}
 const calls:any[]=[],network:any[]=[]
 const ctx:any={organizationId:id(1),projectId:id(2),engagementId:id(9),user:{id:id(10)},userClient:{rpc:async(name:string,args:any)=>{calls.push({name,args});return {data:source}}}}
 const req=new Request('https://edge.example.test',{headers:{Authorization:'Bearer fixture-only',Origin:'https://app.example.test'}})
 const fetcher=(async(url:any,init:any)=>{network.push({url:String(url),body:JSON.parse(init.body),authorization:init.headers.Authorization});return Response.json(prepared)}) as typeof fetch
 const remote={designCapability:async()=>({protocol:'anka-publication-v1',publication_enabled:true,environment:'production',site_id:target.site_id,base_url:target.base_url,design_publication:{protocol:'anka-page-design-publication-v1',renderer_sha256:'b'.repeat(64),retain_theme:true}})}
 return {service:designPublicationService(ctx,req,fetcher),ctx,target,remote,source,prepared,calls,network}
}
Deno.test('publication preparation reads actual user source and fixed broker prepare only',async()=>{
 const f=await fixture(),proof=await f.service.read(id(3),id(5),id(6),f.target,f.remote)
 assertEquals(f.calls[0].name,'read_website_design_draft');assertEquals(f.calls[0].args.p_reply,id(5))
 assertEquals(f.network[0].url,'https://anka-chatgpt-broker-production-e042e349.up.railway.app/website-chat/design-draft')
 assertEquals(f.network[0].body.action,'prepare');assertEquals(f.network[0].body.scope.card_id,id(4));assertEquals(proof.manifest.page.post_content,f.prepared.blocks)
 await f.service.verify({source_kind:'website_design',native_design:proof},f.target,f.remote)
 f.prepared.draft.version='c'.repeat(64)
 await assertRejects(()=>f.service.verify({source_kind:'website_design',native_design:proof},f.target,f.remote),Error,'changed')
})
Deno.test('changed source draft and foreign target cannot become publication proof',async()=>{
 const f=await fixture();f.prepared.draft.blocks='altered';await assertRejects(()=>f.service.read(id(3),id(5),id(6),f.target,f.remote))
 const g=await fixture();g.target.project_id=id(99);await assertRejects(()=>g.service.read(id(3),id(5),id(6),g.target,g.remote))
})
Deno.test('successful publication receipt retry uses the original Work card and request without broker dispatch',async()=>{
 const f=await fixture(),proof=await f.service.read(id(3),id(5),id(6),f.target,f.remote),networkBefore=f.network.length
 f.ctx.admin={rpc:async()=>({data:{sources:[{id:id(11),proof}]}})}
 let fail=true;const writes:any[]=[]
 f.ctx.userClient.rpc=async(name:string,args:any)=>{assertEquals(name,'save_hybrid_work_draft');writes.push(args);return {error:fail?{code:'fixture'}:null}}
 const record={review:{id:id(12),snapshot:{pages:[{qa:{kind:'website_design'},page_id:id(3)}],site_version_id:id(5)},source_selection:[{source_id:id(11),qa_receipt_id:id(13),approval_id:id(14)}]},command:{request_id:id(15)}}
 const result={outcome:'succeeded',receipt:{request_id:id(15),status:'succeeded'}}
 await assertRejects(()=>f.service.receipt(record,result),Error,'read-only recovery');fail=false
 await f.service.receipt(record,result)
 assertEquals(writes[0],writes[1]);assertEquals(writes[1].p_card_id,id(4));assertEquals(writes[1].p_request,id(15));assertEquals(f.network.length,networkBefore)
 const receipt=JSON.parse(writes[1].p_body);assertEquals(receipt.saved_reply_id,id(5));assertEquals(receipt.publication_approval_id,id(14));assertEquals(receipt.site_id,id(8))
})

Deno.test('Figma publication can verify a slow source once within its bounded deadline',async()=>{
 const f=await fixture(),renderer='anka-figma-blocks-v1',version=id(5),approval=id(6),checksum='c'.repeat(64)
 const scope=f.source.design.scope,grantId=id(12)
 const source={source:{id:version,organization_id:scope.organization_id,project_id:scope.project_id,evidence:{
  action:'website_figma_build',page_id:scope.page_id,page_revision:scope.page_revision,page_url:scope.page_url,
  work_item_id:scope.work_item_id,page_title:f.prepared.title,checksum,build:{renderer,executable:true,assets:[],issues:[]}}},
  approval:{id:approval,evidence:{action:'website_figma_build_approval',page_id:scope.page_id,version_id:version,checksum,renderer,target_id:grantId}},
  grant:{target_id:grantId,base_url:f.target.base_url,site_id:f.target.site_id,draft_only:true}}
 const prepared={...f.prepared,pending_media:[],render_contract:{version_id:version,template:renderer,payload_checksum:checksum,blocks_sha256:f.prepared.render_contract.blocks_sha256}}
 const identity=await f.remote.designCapability()
 const remote={designCapability:async()=>({...identity,design_publication:{...identity.design_publication,figma_renderer:renderer,figma_renderer_sha256:'e'.repeat(64)}})}
 f.ctx.userClient.rpc=async(name:string)=>({data:name==='website_figma_execution_source'?source:f.source})
 const originalTimeout=AbortSignal.timeout
 const deadlines:number[]=[],routes:string[]=[]
 let elapsed=48_000
 try{
  AbortSignal.timeout=(ms:number)=>{
   deadlines.push(ms)
   return elapsed>=ms?AbortSignal.abort(new DOMException('Source timed out','TimeoutError')):new AbortController().signal
  }
  const fetcher=(async(url:any,options:any)=>{
   routes.push(new URL(url).pathname)
   options.signal.throwIfAborted()
   return Response.json(prepared)
  }) as typeof fetch
  const service=designPublicationService(f.ctx,new Request('https://app.example.test'),fetcher)
  const read=(figma:boolean)=>service.read(scope.page_id,version,approval,f.target,remote,figma)
  const proof=await read(true)
  assertEquals(proof.manifest.page.post_content,f.prepared.blocks)
  await assertRejects(()=>read(false),DOMException,'Source timed out')
  elapsed=90_000
  await assertRejects(()=>read(true),DOMException,'Source timed out')
  assertEquals(deadlines,[90_000,25_000,90_000])
  assertEquals(routes,['/website-chat/figma-draft','/website-chat/design-draft','/website-chat/figma-draft'])
 }finally{AbortSignal.timeout=originalTimeout}
})
