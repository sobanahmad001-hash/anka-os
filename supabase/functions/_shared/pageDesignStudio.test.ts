import {assertEquals} from 'jsr:@std/assert@1.0.14'
import {pageDesignAudit} from './websitePageDesign.ts'
import fixture from '../../../tools/page-design-studio.proposal.json' with {type:'json'}
Deno.test('native audit saves a selected-section visual proposal without accepting changed copy or destinations',async()=>{
 const base=structuredClone(fixture),generated=structuredClone(fixture)
 const key=base.content.sections[0].key
 generated.content.sections[0].heading='Model replaced approved words'
 generated.layout.sections[0].surface='ink'
 generated.layout.sections[1].surface='ink'
 const allowed_paths=[...base.site.navigation.map(s=>s.path),...base.content.sections.flatMap(s=>[s.action?.path,s.secondary_action?.path]).filter(Boolean)]
 const binding={allowed_paths,scope:{page_id:'fixture'},sources:{moodboard:{}},moodboard_body:'Saved board\n'+JSON.stringify({colors:[base.tokens.palette.background,base.tokens.palette.ink,base.tokens.palette.border]}),base_design:{id:'saved',proposal:base,protected_sections:[]},edit:{mode:'visual',section:key}}
 const result=await pageDesignAudit(JSON.stringify(generated),binding)
 const design=result.manifest.website_page_design
 assertEquals(design.status,'pending_review')
 if(!('proposal' in design))throw Error('Expected audited proposal')
 assertEquals(design.proposal.content,base.content)
 assertEquals(design.proposal.site,base.site)
 assertEquals(design.proposal.layout.sections[0].surface,'ink')
 assertEquals(design.proposal.layout.sections[1],base.layout.sections[1])
 assertEquals(design.version?.parent_id,'saved')
})
Deno.test('approved page copy is a pinned source and omitted wording fails native audit',async()=>{
 const proposal=structuredClone(fixture)
 const binding={allowed_paths:[...proposal.site.navigation.map(s=>s.path),...proposal.content.sections.flatMap(s=>[s.action?.path,s.secondary_action?.path]).filter(Boolean)],scope:{page_id:'fixture'},sources:{moodboard:{},content:{version_id:'exact-copy',approval_id:'owner-receipt'}},moodboard_body:'Saved board\n'+JSON.stringify({colors:[proposal.tokens.palette.background,proposal.tokens.palette.ink,proposal.tokens.palette.border]}),approved_content:{body:proposal.content.sections[0].heading}}
 const accepted=await pageDesignAudit(JSON.stringify(proposal),binding)
 assertEquals(accepted.manifest.website_page_design.status,'pending_review')
 assertEquals(accepted.manifest.website_page_design.sources.content.version_id,'exact-copy')
 proposal.content.sections[0].heading='Unapproved replacement'
 const rejected=await pageDesignAudit(JSON.stringify(proposal),binding)
 assertEquals(rejected.manifest.website_page_design.status,'failed_validation')
})
