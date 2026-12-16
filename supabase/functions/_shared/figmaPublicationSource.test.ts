import {deepStrictEqual as assertEquals,rejects as assertRejects} from 'node:assert/strict'
import {FIGMA_RENDERER,proveFigmaPublicationSource} from './figmaPublicationSource.js'
import {sha} from './websiteStaging.js'

const id=(n:number)=>'77200000-0000-4000-8000-'+String(n).padStart(12,'0')
const origin='https://fixture.example.test'
async function fixture(){
 const scope={organization_id:id(1),project_id:id(2),card_kind:'engagement_work_item',card_id:id(3)}
 const target={id:id(5),site_id:id(4),organization_id:id(1),project_id:id(2),base_url:origin}
 const grant={...scope,target_id:id(7),site_id:id(4),base_url:origin,draft_only:true}
 const evidence={action:'website_figma_build',page_id:id(8),page_revision:1,work_item_id:id(3),page_url:origin+'/buyer/',page_title:'Buyer',
   checksum:'a'.repeat(64),build:{renderer:FIGMA_RENDERER,executable:true,issues:[],assets:[{id:'desktop/1:2',checksum:'b'.repeat(64)}]}}
 const source={source:{id:id(6),organization_id:id(1),project_id:id(2),evidence},approval:{id:id(9),evidence:{
    action:'website_figma_build_approval',version_id:id(6),page_id:id(8),checksum:evidence.checksum,renderer:FIGMA_RENDERER,target_id:id(7)}},grant}
 const blocks='<!-- wp:group --><div>Buyer</div><!-- /wp:group -->'
 const prepared={published:false,pending_media:[],blocks,title:'Buyer',draft:{scope,origin,site_id:id(4),post_id:30,status:'draft',version:'c'.repeat(64),blocks,title:'Buyer'},
   render_contract:{template:FIGMA_RENDERER,version_id:id(6),payload_checksum:evidence.checksum,blocks_sha256:await sha(new TextEncoder().encode(blocks))}}
 return {source,prepared,target}
}
Deno.test('large reviewed Figma drafts require the installed receiver’s exact byte capability',async()=>{
 const {source,prepared,target}=await fixture()
 async function fill(bytes:number){
   const blocks='é'.repeat(Math.floor(bytes/2))+(bytes%2?'A':'')
   prepared.blocks=blocks;prepared.draft.blocks=blocks
   prepared.render_contract.blocks_sha256=await sha(new TextEncoder().encode(blocks))
 }
 await fill(230000)
 await assertRejects(()=>proveFigmaPublicationSource(source,prepared,target))
 await assertRejects(()=>proveFigmaPublicationSource(source,prepared,target,{figma_max_block_bytes:999999}))
 await fill(300000)
 const proof=await proveFigmaPublicationSource(source,prepared,target,{figma_max_block_bytes:300000})
 assertEquals(proof.manifest.page.blocks_sha256,prepared.render_contract.blocks_sha256)
 await fill(300001)
 await assertRejects(()=>proveFigmaPublicationSource(source,prepared,target,{figma_max_block_bytes:300000}))
})

Deno.test('Figma publication binds the verified draft, image manifest, project, site and original approval',async()=>{
 const {source,prepared,target}=await fixture()
 const proof=await proveFigmaPublicationSource(source,prepared,target)
 assertEquals(proof.manifest.source_draft.post_id,30)
 assertEquals(proof.manifest.reviewed_images,source.source.evidence.build.assets)
 assertEquals(proof.manifest.page.path,'/buyer')
 await assertRejects(()=>proveFigmaPublicationSource(source,prepared,{...target,project_id:id(88)}))
 await assertRejects(()=>proveFigmaPublicationSource(source,{...prepared,pending_media:['1:2']},target))
 await assertRejects(()=>proveFigmaPublicationSource(source,{...prepared,draft:{...prepared.draft,blocks:'Changed'}},target))
 await assertRejects(()=>proveFigmaPublicationSource({...source,grant:{...source.grant,site_id:id(99)}},prepared,target))
})

Deno.test('a reviewed legacy thumbnail or missing main heading cannot enter publication',async()=>{
 const {source,prepared,target}=await fixture()
 const build:any=source.source.evidence.build
 build.assets[0].export_scale=0.25
 await assertRejects(proveFigmaPublicationSource(source,prepared,target),/full-resolution/)
 delete build.assets[0].export_scale
 build.frames={desktop:{kind:'group',children:[]}}
 await assertRejects(proveFigmaPublicationSource(source,prepared,target),/single H1/)
})
