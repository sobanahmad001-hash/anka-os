import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {proveWebsiteDesignPublicationSource as prove, requireWebsiteDesignPublicationCapability as capability} from '../../supabase/functions/_shared/websiteDesignPublication.js'
import {websiteNativeSnapshotChecksum as digest} from '../../supabase/functions/_shared/websiteNativeDesign.js'
const id = n => `10000000-0000-4000-8000-${String(n).padStart(12,'0')}`
async function fixture() {
 const scope={organization_id:id(1),project_id:id(2),page_id:id(3),work_item_id:id(4),page_revision:1,page_url:'https://fixture.example.test/services/advisory/'}
 const proposal={content:{title:'Fixture advisory'}}, checksum=await digest(proposal), blocks='<!-- wp:paragraph --><p>Fixture reviewed text</p><!-- /wp:paragraph -->'
 const source={reply_id:id(5),design:{schema:'website_page_design_proposal',schema_version:1,status:'pending_review',scope,proposal,payload_checksum:checksum,sources:{moodboard:{source_mode:'native'}}},approvals:[{id:id(6),reply_id:id(5),payload_checksum:checksum,organization_id:id(1),project_id:id(2),page_id:id(3),review_mode:'native',renderer_version:'anka-native-desktop-mobile-v1',image_manifest:[]}]}
 const target={id:id(7),site_id:id(8),organization_id:id(1),project_id:id(2),base_url:'https://fixture.example.test'}
 const prepared={published:false,title:proposal.content.title,blocks,render_contract:{schema:'anka_website_design_blocks',schema_version:1,template:'anka-native-desktop-mobile-v1',reply_id:id(5),approval_id:id(6),payload_checksum:checksum,scope,draft_only:true,blocks_sha256:createHash('sha256').update(blocks).digest('hex')},draft:{scope:{organization_id:id(1),project_id:id(2),card_kind:'engagement_work_item',card_id:id(4)},site_id:id(8),origin:target.base_url,post_id:30,status:'draft',version:'a'.repeat(64),blocks,title:proposal.content.title}}
 return {source,prepared,target}
}
test('saved source proof preserves exact hierarchy and never authorizes publication',async()=>{const f=await fixture();const p=await prove(f.source,f.prepared,f.target);assert.equal(p.publication_authorized,false);assert.equal(p.manifest.reply_id,id(5));assert.equal(p.manifest.page.path,'/services/advisory');assert.equal(p.manifest.page.post_content,f.prepared.blocks);assert.equal(p.source_sha256,await digest(p.manifest))})
test('changed version, draft bytes, unresolved media, foreign card and target fail closed',async()=>{
 for(const change of [f=>f.source.design.proposal.content.title='Changed',f=>f.prepared.draft.blocks='Changed',f=>f.prepared.pending_media=['missing'],f=>f.prepared.draft.scope.card_id=id(99),f=>f.target.site_id=id(99),f=>f.prepared.render_contract.reply_id=id(99)]){const f=await fixture();change(f);await assert.rejects(prove(f.source,f.prepared,f.target))}
})
test('draft receiver and old publisher cannot claim saved-design publication capability',async()=>{const f=await fixture(),sha='b'.repeat(64);assert.throws(()=>capability({draft_only:true},f.target,sha));const identity={protocol:'anka-publication-v1',publication_enabled:true,environment:'production',site_id:f.target.site_id,base_url:f.target.base_url};assert.throws(()=>capability(identity,f.target,sha));identity.design_publication={protocol:'anka-page-design-publication-v1',renderer_sha256:sha,retain_theme:true};assert.doesNotThrow(()=>capability(identity,f.target,sha));assert.throws(()=>capability(identity,f.target,'c'.repeat(64)))})

