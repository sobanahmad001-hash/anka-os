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
 const ctx={organizationId:id(1),projectId:id(2),engagementId:id(9),user:{id:id(10)},userClient:{rpc:async(name:string,args:any)=>{calls.push({name,args});return {data:source}}}}
 const req=new Request('https://edge.example.test',{headers:{Authorization:'Bearer fixture-only',Origin:'https://app.example.test'}})
 const fetcher=(async(url:any,init:any)=>{network.push({url:String(url),body:JSON.parse(init.body),authorization:init.headers.Authorization});return Response.json(prepared)}) as typeof fetch
 const remote={designCapability:async()=>({protocol:'anka-publication-v1',publication_enabled:true,environment:'production',site_id:target.site_id,base_url:target.base_url,design_publication:{protocol:'anka-page-design-publication-v1',renderer_sha256:'b'.repeat(64),retain_theme:true}})}
 return {service:designPublicationService(ctx,req,fetcher),target,remote,source,prepared,calls,network}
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

